import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepare, changeStats, classShares, yearsOf, position } from "../web/data.js";
import * as geo from "../web/geo.js";
import { geoTiff, NODATA } from "../web/geotiff.js";
import { toCsv } from "../web/kit.js";
import { checkRequest, composite, readNpy, summarise, median, SIZE } from "../web/live.js";

const data = prepare(JSON.parse(readFileSync(new URL("../web/data.json", import.meta.url))));
const bay = data.areas[0];
const [first, last] = [yearsOf(bay)[0], yearsOf(bay).at(-1)];
const [w, s, e, n] = bay.bbox;
const whole = [[[w, s], [e, s], [e, n], [w, n]]];
const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`);

// a 4 x 4 one-degree area with known values
function toy() {
  const grid = (values) => ({ grid: Float32Array.from(values), scenes: [] });
  const before = Array(16).fill(0.7);
  const after = before.slice();
  for (const i of [0, 1, 4, 15]) after[i] = 0.1;
  return {
    id: "toy", name: "Toy", bbox: [0, 0, 1, 1], n: 4, widthKm: 4, heightKm: 4, elevation: [0, 10],
    metres: Float32Array.from({ length: 16 }, (_, i) => i), water: new Uint8Array(16),
    years: { 2019: grid(before), 2025: grid(after) },
  };
}

test("cell lookup is the inverse of cell position", () => {
  for (const i of [0, 191, 5000, bay.n * bay.n - 1]) {
    const p = position(bay, i);
    assert.equal(geo.indexAt(bay, p.lon, p.lat), i);
  }
  assert.equal(geo.indexAt(bay, 0, 0), -1);
});

test("a zone covering the whole area matches the area statistics", () => {
  const mask = geo.maskRings(bay, whole);
  assert.equal(mask.reduce((a, b) => a + b, 0), bay.n * bay.n);
  const z = geo.zonal(bay, mask, last);
  close(z.km2, bay.widthKm * bay.heightKm, 1e-6);
  close(z.classKm2.reduce((a, b) => a + b, 0), z.km2 * z.clear, 1e-6);
  const shares = classShares(bay, last);
  close(z.classKm2[0] / (z.km2 * z.clear), shares[0], 1e-9);
});

test("holes are left out of a zone", () => {
  const a = toy();
  const rings = [[[0, 0], [1, 0], [1, 1], [0, 1]], [[0.25, 0.25], [0.75, 0.25], [0.75, 0.75], [0.25, 0.75]]];
  assert.equal(geo.maskRings(a, rings).reduce((x, y) => x + y, 0), 12);
});

test("transitions add up and record the change", () => {
  const a = toy(), m = geo.transitions(a, "2019", "2025");
  close(m.flat().reduce((x, y) => x + y, 0), 16);
  close(m[4][1], 4); // dense to built or bare
  close(m[4][4], 12);
});

test("hotspots are connected patches with a correct outline", () => {
  const a = toy(), patches = geo.hotspots(a, "2019", "2025", { minKm2: 0.5 });
  assert.deepEqual(patches.map((p) => p.cells.length), [3, 1]);
  const rings = geo.outline(patches[0].cells, 4);
  assert.equal(rings.length, 1);
  assert.equal(rings[0].length, 6); // an L shape has six corners
  const json = geo.patchesGeoJson(a, patches);
  const ring = json.features[0].geometry.coordinates[0];
  assert.deepEqual(ring[0], ring.at(-1));
  assert.equal(geo.hotspots(a, "2019", "2025", { direction: "gain" }).length, 0);
});

test("outline of a ring of cells has a hole", () => {
  const cells = [0, 1, 2, 4, 6, 8, 9, 10];
  assert.equal(geo.outline(cells, 4).length, 2);
});

test("patch areas agree with the change statistics", () => {
  const stats = changeStats(bay, first, last, 0.1);
  const total = geo.hotspots(bay, first, last, { minKm2: 0 }).reduce((t, p) => t + p.km2, 0);
  close(total, stats.lostKm2, 1e-6);
});

test("transect measures distance and samples the grid", () => {
  const p = geo.profile(bay, [[-122.4, 37.5], [-122.0, 37.5]], 50);
  close(p.length, geo.haversineKm([-122.4, 37.5], [-122.0, 37.5]), 1e-9);
  assert.equal(p.rows.length, 50);
  assert.equal(p.rows[0].metres, bay.metres[geo.indexAt(bay, -122.4, 37.5)]);
});

test("reads GeoJSON, KML and CSV", () => {
  const json = geo.parseVectors(JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", properties: { name: "Site" }, geometry: { type: "Polygon", coordinates: [[[1, 1], [2, 1], [2, 2], [1, 1]]] } }] }), "a.geojson");
  assert.equal(json.polygons[0].name, "Site");
  assert.equal(json.polygons[0].rings[0].length, 3);
  const kml = geo.parseVectors(`<?xml version="1.0"?><kml><Placemark><name>Plot &amp; road</name><Polygon><outerBoundaryIs><LinearRing><coordinates>1,1,0 2,1,0 2,2,0 1,1,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark><Placemark><LineString><coordinates>1,1 2,2</coordinates></LineString></Placemark></kml>`, "a.kml");
  assert.equal(kml.polygons[0].name, "Plot & road");
  assert.equal(kml.lines.length, 1);
  const csv = geo.parseVectors('name;latitude;longitude\n"Plot; A";31.5;74.3\nbad;x;y\n', "p.csv");
  assert.deepEqual(csv.points, [{ name: "Plot; A", lon: 74.3, lat: 31.5 }]);
  assert.equal(csv.skipped, 1);
});

test("rejects files it cannot use", () => {
  assert.throws(() => geo.parseVectors("{nope", "a.json"), /valid JSON/);
  assert.throws(() => geo.parseVectors("a,b\n1,2", "a.csv"), /lat and lon/);
  assert.throws(() => geo.parseVectors('{"type":"Polygon","coordinates":[[[500000,1],[2,1],[2,2]]]}'), /WGS84/);
  assert.throws(() => geo.parseVectors('{"type":"FeatureCollection","features":[]}'), /No polygons/);
});

test("GeoTIFF header and values", () => {
  const a = toy(), values = Float32Array.from(a.years[2025].grid);
  values[5] = NaN;
  const bytes = geoTiff(a, values), view = new DataView(bytes.buffer);
  assert.equal(view.getUint16(0, true), 0x4949);
  assert.equal(view.getUint16(2, true), 42);
  const count = view.getUint16(8, true);
  const tags = {};
  for (let k = 0; k < count; k++) tags[view.getUint16(10 + k * 12, true)] = view.getUint32(10 + k * 12 + 8, true);
  assert.equal(view.getFloat32(tags[273] + 5 * 4, true), NODATA);
  close(view.getFloat32(tags[273], true), 0.1, 1e-6);
  close(view.getFloat64(tags[33550], true), 0.25);
});

test("CSV cells cannot start a spreadsheet formula", () => {
  assert.equal(toCsv([["=1+1", "-cmd", "-0.25", 'a"b']]), `"'=1+1","'-cmd","-0.25","a""b"`);
});

test("new area requests are checked", () => {
  const ok = { bbox: [73, 33, 73.3, 33.3], years: [2019, 2025], months: [6, 8] };
  assert.equal(checkRequest(ok), null);
  assert.match(checkRequest({ ...ok, bbox: [73, 33, 75, 33.3] }), /at most/);
  assert.match(checkRequest({ ...ok, years: [2025] }), /two years/);
  assert.match(checkRequest({ ...ok, months: [9, 2] }), /season/);
  assert.match(checkRequest({ ...ok, bbox: [73, NaN, 74, 34] }), /four edges/);
});

test("compositing takes the median and drops cloud", () => {
  const cells = SIZE * SIZE, dn = (reflectance) => Math.round((reflectance + 0.2) / 0.0000275);
  const scene = (red, nir, qa) => {
    const data = new Uint16Array(6 * cells);
    [dn(red), dn(red), dn(red), dn(nir), qa, 255].forEach((v, b) => data.fill(v, b * cells, (b + 1) * cells));
    return { data, bands: 6 };
  };
  const c = composite([scene(0.1, 0.5, 21824), scene(0.1, 0.5, 21824), scene(0.6, 0.6, 22280 | 8)]);
  close(c.ndvi[0], (0.5 - 0.1) / (0.5 + 0.1), 1e-3);
  assert.equal(summarise(c.ndvi, c.evi, []).coverage, 1);
  assert.equal(median([3, 1, 2]), 2);
  assert.ok(Number.isNaN(median([])));
});

test("reads a NumPy array", () => {
  let header = "{'descr': '<u2', 'fortran_order': False, 'shape': (1, 1, 2), }";
  header = header.padEnd(117, " ") + "\n";
  const bytes = new Uint8Array(10 + header.length + 4);
  bytes.set([0x93, 78, 85, 77, 80, 89, 1, 0, header.length, 0]);
  bytes.set(new TextEncoder().encode(header), 10);
  new DataView(bytes.buffer).setUint16(10 + header.length, 513, true);
  const out = readNpy(bytes.buffer);
  assert.deepEqual([out.bands, out.data[0]], [1, 513]);
});
