// Spatial analysis on the composite grids. Pure functions: no DOM, so they run in tests as they are.
import { CLASSES, classAt, position } from "./data.js";

export const cellKm2 = (area) => (area.widthKm * area.heightKm) / (area.n * area.n);

export function indexAt(area, lon, lat) {
  const [w, s, e, north] = area.bbox;
  if (lon < w || lon > e || lat < s || lat > north) return -1;
  const x = Math.min(area.n - 1, Math.floor(((lon - w) / (e - w)) * area.n));
  const y = Math.min(area.n - 1, Math.floor(((north - lat) / (north - s)) * area.n));
  return y * area.n + x;
}

// longitude/latitude -> grid units (0..n), origin top left
export function toGrid(area, [lon, lat]) {
  const [w, s, e, north] = area.bbox;
  return [((lon - w) / (e - w)) * area.n, ((north - lat) / (north - s)) * area.n];
}
export function fromGrid(area, x, y) {
  const [w, s, e, north] = area.bbox;
  return [w + (x / area.n) * (e - w), north - (y / area.n) * (north - s)];
}

export function haversineKm([lon1, lat1], [lon2, lat2]) {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(a));
}

// ---------- reading uploaded files
const MAX_VERTICES = 20000, MAX_FEATURES = 500;
const validPoint = (p) => Array.isArray(p) && Number.isFinite(+p[0]) && Number.isFinite(+p[1]) && Math.abs(+p[0]) <= 180 && Math.abs(+p[1]) <= 90;
const clean = (list) => {
  if (!Array.isArray(list) || !list.every(validPoint)) throw new Error("Coordinates must be longitude, latitude in degrees (WGS84).");
  return list.map((p) => [+p[0], +p[1]]);
};
const ringOf = (list) => {
  const ring = clean(list);
  const [a, b] = [ring[0], ring[ring.length - 1]];
  if (ring.length > 1 && a[0] === b[0] && a[1] === b[1]) ring.pop();
  if (ring.length < 3) throw new Error("A polygon needs at least three corners.");
  return ring;
};

function fromGeoJson(json) {
  const out = { polygons: [], lines: [], points: [] };
  const walk = (g, name) => {
    if (!g) return;
    const label = (kind, list) => name || `${kind} ${list.length + 1}`;
    if (g.type === "FeatureCollection") (g.features || []).forEach((f) => walk(f, ""));
    else if (g.type === "Feature") walk(g.geometry, String(g.properties?.name ?? g.properties?.Name ?? g.properties?.title ?? "").slice(0, 60));
    else if (g.type === "GeometryCollection") (g.geometries || []).forEach((x) => walk(x, name));
    else if (g.type === "Polygon") out.polygons.push({ name: label("Area", out.polygons), rings: g.coordinates.map(ringOf) });
    else if (g.type === "MultiPolygon") out.polygons.push({ name: label("Area", out.polygons), rings: g.coordinates.flatMap((p) => p.map(ringOf)) });
    else if (g.type === "LineString") out.lines.push({ name: label("Line", out.lines), coords: clean(g.coordinates) });
    else if (g.type === "MultiLineString") g.coordinates.forEach((c) => out.lines.push({ name: label("Line", out.lines), coords: clean(c) }));
    else if (g.type === "Point") out.points.push({ name: label("Point", out.points), lon: clean([g.coordinates])[0][0], lat: +g.coordinates[1] });
    else if (g.type === "MultiPoint") g.coordinates.forEach((c) => walk({ type: "Point", coordinates: c }, name));
    else throw new Error("Unsupported geometry: " + String(g.type));
  };
  walk(json, "");
  return out;
}

function fromKml(text) {
  const out = { polygons: [], lines: [], points: [] };
  const tag = (s, t) => [...s.matchAll(new RegExp(`<(?:\\w+:)?${t}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${t}>`, "g"))].map((m) => m[1]);
  const coords = (s) => tag(s, "coordinates").map((c) => c.trim().split(/\s+/).map((t) => t.split(",").slice(0, 2).map(Number)));
  const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  for (const mark of tag(text, "Placemark")) {
    const name = (tag(mark, "name")[0] || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&(amp|lt|gt|quot|apos);/g, (_, k) => entities[k]).trim().slice(0, 60);
    for (const poly of tag(mark, "Polygon")) out.polygons.push({ name: name || `Area ${out.polygons.length + 1}`, rings: coords(poly).map(ringOf) });
    for (const line of tag(mark, "LineString")) coords(line).forEach((c) => out.lines.push({ name: name || `Line ${out.lines.length + 1}`, coords: clean(c) }));
    for (const pt of tag(mark, "Point")) coords(pt).forEach((c) => (clean(c), out.points.push({ name: name || `Point ${out.points.length + 1}`, lon: c[0][0], lat: c[0][1] })));
  }
  return out;
}

export function parseCsvRows(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  const first = text.split("\n", 1)[0];
  const sep = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') (cell += '"'), i++;
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === sep) row.push(cell), (cell = "");
    else if (c === "\n") row.push(cell), rows.push(row), (row = []), (cell = "");
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  return rows.filter((r) => r.some((v) => v.trim()));
}

function fromCsv(text) {
  const [head, ...rows] = parseCsvRows(text);
  const find = (...names) => (head || []).findIndex((h) => names.includes(h.trim().toLowerCase()));
  const lat = find("lat", "latitude", "y"), lon = find("lon", "lng", "long", "longitude", "x"), name = find("name", "id", "site", "plot", "label");
  if (lat < 0 || lon < 0) throw new Error("The CSV needs a header row with lat and lon columns.");
  const points = [];
  rows.forEach((r) => {
    const x = parseFloat(r[lon]), y = parseFloat(r[lat]);
    if (validPoint([x, y])) points.push({ name: (r[name] || `Point ${points.length + 1}`).trim().slice(0, 60), lon: x, lat: y });
  });
  return { polygons: [], lines: [], points, skipped: rows.length - points.length };
}

export function parseVectors(text, filename = "") {
  if (text.length > 3_000_000) throw new Error("The file is larger than 3 MB. Simplify it first.");
  text = text.replace(/^﻿/, "");
  const head = text.trimStart()[0];
  let out;
  if (/\.kml$/i.test(filename) || head === "<") out = fromKml(text);
  else if (head === "{") {
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error("That file is not valid JSON.");
    }
    out = fromGeoJson(json);
  } else out = fromCsv(text);
  const vertices = [...out.polygons.flatMap((p) => p.rings), ...out.lines.map((l) => l.coords)].reduce((s, r) => s + r.length, 0);
  if (vertices > MAX_VERTICES || out.polygons.length + out.lines.length + out.points.length > MAX_FEATURES)
    throw new Error(`Too much geometry: the limit is ${MAX_FEATURES} features and ${MAX_VERTICES} vertices.`);
  if (!out.polygons.length && !out.lines.length && !out.points.length) throw new Error("No polygons, lines or points were found in that file.");
  return out;
}

// ---------- zones
export function insideRings(rings, lon, lat) {
  let inside = false; // even-odd rule, so holes and separate parts work
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  return inside;
}

export function maskRings(area, rings) {
  const mask = new Uint8Array(area.n * area.n);
  const xs = rings.flat().map((p) => p[0]), ys = rings.flat().map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  for (let i = 0; i < mask.length; i++) {
    const { lon, lat } = position(area, i);
    if (lon >= x0 && lon <= x1 && lat >= y0 && lat <= y1 && insideRings(rings, lon, lat)) mask[i] = 1;
  }
  return mask;
}

export function zonal(area, mask, year) {
  const grid = area.years[year].grid, values = [], classes = CLASSES.map(() => 0);
  let cells = 0;
  for (let i = 0; i < grid.length; i++) {
    if (mask && !mask[i]) continue;
    cells++;
    if (Number.isNaN(grid[i])) continue;
    classes[classAt(area, year, i)]++;
    if (!area.water[i]) values.push(grid[i]);
  }
  values.sort((a, b) => a - b);
  const n = values.length, mean = n ? values.reduce((s, v) => s + v, 0) / n : NaN;
  const km2 = cellKm2(area);
  return {
    cells,
    km2: cells * km2,
    clear: cells ? classes.reduce((s, c) => s + c, 0) / cells : 0,
    landCells: n,
    mean,
    median: n ? (values[(n - 1) >> 1] + values[n >> 1]) / 2 : NaN,
    sd: n ? Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / n) : NaN,
    min: n ? values[0] : NaN,
    max: n ? values[n - 1] : NaN,
    vegetated: n ? values.filter((v) => v > 0.4).length / n : NaN,
    classKm2: classes.map((c) => c * km2),
  };
}

// matrix[a][b] = km² that was class a in `from` and class b in `to`
export function transitions(area, from, to, mask) {
  const matrix = CLASSES.map(() => CLASSES.map(() => 0));
  const km2 = cellKm2(area);
  for (let i = 0; i < area.n * area.n; i++) {
    if (mask && !mask[i]) continue;
    if (Number.isNaN(area.years[from].grid[i]) || Number.isNaN(area.years[to].grid[i])) continue;
    matrix[classAt(area, from, i)][classAt(area, to, i)] += km2;
  }
  return matrix;
}

// ---------- change patches
// Outline of a set of cells as closed rings in grid units. Each cell contributes the edges that face outside.
export function outline(cells, n) {
  const set = new Set(cells), edges = new Map();
  const add = (x0, y0, x1, y1) => {
    const key = y0 * (n + 1) + x0;
    (edges.get(key) || edges.set(key, []).get(key)).push([x1, y1]);
  };
  for (const i of cells) {
    const x = i % n, y = Math.floor(i / n);
    if (y === 0 || !set.has(i - n)) add(x, y, x + 1, y);
    if (x === n - 1 || !set.has(i + 1)) add(x + 1, y, x + 1, y + 1);
    if (y === n - 1 || !set.has(i + n)) add(x + 1, y + 1, x, y + 1);
    if (x === 0 || !set.has(i - 1)) add(x, y + 1, x, y);
  }
  const rings = [];
  for (const [start, list] of edges) {
    while (list.length) {
      let [x, y] = [start % (n + 1), Math.floor(start / (n + 1))];
      const ring = [[x, y]];
      let dir = null;
      for (;;) {
        const out = edges.get(y * (n + 1) + x);
        if (!out?.length) break;
        // where two cells touch at a corner, turn right first so rings never cross
        let pick = 0;
        if (out.length > 1 && dir) pick = Math.max(0, out.findIndex(([nx, ny]) => nx - x === -dir[1] && ny - y === dir[0]));
        const [nx, ny] = out.splice(pick, 1)[0];
        const step = [nx - x, ny - y];
        if (dir && step[0] === dir[0] && step[1] === dir[1]) ring.pop(); // merge straight runs
        ring.push([nx, ny]);
        [x, y, dir] = [nx, ny, step];
        if (x === ring[0][0] && y === ring[0][1]) break;
      }
      ring.pop();
      rings.push(ring);
    }
  }
  return rings;
}

export function hotspots(area, from, to, { threshold = 0.1, direction = "loss", minKm2 = 1, mask } = {}) {
  const a = area.years[from].grid, b = area.years[to].grid, n = area.n, km2 = cellKm2(area);
  const hit = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) {
    const d = b[i] - a[i];
    if (!area.water[i] && (!mask || mask[i]) && (direction === "loss" ? d < -threshold : d > threshold)) hit[i] = 1;
  }
  const patches = [], stack = [];
  for (let s = 0; s < n * n; s++) {
    if (!hit[s]) continue;
    const cells = [];
    hit[s] = 0;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop(), x = i % n;
      cells.push(i);
      for (const j of [x > 0 ? i - 1 : -1, x < n - 1 ? i + 1 : -1, i - n, i + n])
        if (j >= 0 && j < n * n && hit[j]) (hit[j] = 0), stack.push(j);
    }
    if (cells.length * km2 < minKm2) continue;
    let sx = 0, sy = 0, diff = 0;
    for (const i of cells) (sx += (i % n) + 0.5), (sy += Math.floor(i / n) + 0.5), (diff += b[i] - a[i]);
    const [lon, lat] = fromGrid(area, sx / cells.length, sy / cells.length);
    patches.push({ cells, km2: cells.length * km2, mean: diff / cells.length, lon, lat });
  }
  return patches.sort((p, q) => q.km2 - p.km2);
}

// GeoJSON polygons of the patches, outer rings counter-clockwise with their holes.
export function patchesGeoJson(area, patches, properties = {}) {
  const signed = (r) => r.reduce((s, [x, y], i) => s + x * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * y, 0) / 2;
  return {
    type: "FeatureCollection",
    features: patches.map((p, k) => {
      const rings = outline(p.cells, area.n).sort((a, b) => Math.abs(signed(b)) - Math.abs(signed(a)));
      const coordinates = rings.map((ring) => {
        const out = ring.map(([x, y]) => fromGrid(area, x, y).map((v) => +v.toFixed(6)));
        out.push(out[0]);
        return out;
      });
      return { type: "Feature", properties: { rank: k + 1, km2: +p.km2.toFixed(3), mean_ndvi_change: +p.mean.toFixed(4), ...properties }, geometry: { type: "Polygon", coordinates } };
    }),
  };
}

// ---------- transects
export function profile(area, coords, samples = 160) {
  const legs = coords.slice(1).map((p, i) => haversineKm(coords[i], p));
  const length = legs.reduce((s, v) => s + v, 0);
  const rows = [];
  for (let k = 0; k < samples; k++) {
    let d = (length * k) / (samples - 1), leg = 0;
    while (leg < legs.length - 1 && d > legs[leg]) d -= legs[leg++];
    const t = legs[leg] ? Math.min(1, d / legs[leg]) : 0;
    const lon = coords[leg][0] + (coords[leg + 1][0] - coords[leg][0]) * t, lat = coords[leg][1] + (coords[leg + 1][1] - coords[leg][1]) * t;
    const i = indexAt(area, lon, lat);
    rows.push({
      km: (length * k) / (samples - 1), lon, lat,
      metres: i < 0 ? null : area.metres[i],
      ndvi: Object.fromEntries(Object.keys(area.years).map((y) => [y, i < 0 || Number.isNaN(area.years[y].grid[i]) ? null : area.years[y].grid[i]])),
    });
  }
  return { length, rows };
}
