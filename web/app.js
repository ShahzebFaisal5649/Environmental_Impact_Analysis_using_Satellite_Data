import { h, store, toast, stat, card, pageHead, empty, segmented, lineChart, barList, columns, download, toCsv, createApp } from "./kit.js";
import { position, place, changeStats, classShares, classAt, yearsOf, paint, CLASSES, CHANGE } from "./data.js";
import * as geo from "./geo.js";
import { geoTiff, NODATA } from "./geotiff.js";
import { fetchArea, checkRequest, LIMITS } from "./live.js";
import { loadAreas, saveArea, deleteArea, clearAreas } from "./areas.js";
import { mapSheet } from "./mapsheet.js";
import { terrainStage, fitExaggeration } from "./scenes.js";
import { reducedMotion } from "./scene.js";

const data = await loadAreas();
const byId = (id) => data.areas.find((a) => a.id === id) || data.areas[0];
const pc = (v) => (Number.isFinite(v) ? (100 * v).toFixed(1) + "%" : "–");
const km = (v) => (v >= 100 ? Math.round(v).toLocaleString("en-US") : v.toFixed(v >= 10 ? 1 : 2)) + " km²";
const fx = (v, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : "–");
const rgb = (c) => `rgb(${c.join(",")})`;
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "area";
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const saved = (key) => ({
  all: () => store.get(key, []),
  in: (area) => store.get(key, []).filter((x) => x.area === area.id),
  add: (items) => store.set(key, [...store.get(key, []), ...items]),
  remove: (id) => store.set(key, store.get(key, []).filter((x) => x.id !== id)),
  update: (id, patch) => store.set(key, store.get(key, []).map((x) => (x.id === id ? { ...x, ...patch } : x))),
});
const Points = saved("greenline.points"), Zones = saved("greenline.zones"), Lines = saved("greenline.lines");
const known = (list) => list.filter((x) => data.areas.some((a) => a.id === x.area));

let live = [];
const keep = (c) => (live.push(c), c);
const done = () => () => (live.forEach((c) => c.dispose()), (live = []));

// ---------- small controls
const select = (label, options, value, onchange) => {
  const s = h("select", { onchange: () => onchange(s.value) }, options.map(([v, t]) => h("option", { value: v }, t)));
  s.value = value;
  return h("label", null, label, s);
};
const yearSelect = (label, area, value, onchange) => select(label, yearsOf(area).map((y) => [y, y]), value, onchange);
const range = (label, attrs, fmt, onchange) => {
  const out = h("span", { class: "muted" }, fmt(+attrs.value));
  const input = h("input", { type: "range", ...attrs, "aria-label": label, oninput: () => ((out.textContent = fmt(+input.value)), onchange(+input.value)) });
  return h("label", null, h("span", null, label + " ", out), input);
};
const button = (text, onclick, cls) => h("button", { type: "button", class: cls, onclick }, text);
const filePick = (label, accept, onText) => {
  const input = h("input", { type: "file", accept, class: "sr", onchange: async () => {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    if (file.size > 3_000_000) return toast("The file is larger than 3 MB.");
    try {
      onText(await file.text(), file.name);
    } catch (e) {
      toast(e.message);
    }
  } });
  return h("label", { class: "btn file" }, label, input);
};
const legend = (items) => h("ul", { class: "legend" }, [...items, { name: "No clear view", color: [22, 28, 32] }].map((c) => h("li", null, h("i", { style: "background:" + rgb(c.color) }), c.name)));
const legendFor = (layer) =>
  layer.kind === "change" ? legend(CHANGE) : layer.kind === "ndvi" ? legend(CLASSES)
    : layer.kind === "stack" ? h("p", { class: "muted" }, "Bottom: natural colour. Middle: vegetation classes. Top: change.")
    : layer.kind === "photo" ? h("p", { class: "muted" }, "Natural colour from the red, green and blue bands of the same seasonal composite.")
    : h("p", { class: "muted" }, "Copernicus elevation, low to high.");
const table = (head, rows) => h("div", { class: "scroll" }, h("table", null, h("thead", null, h("tr", null, head.map((c, i) => h("th", { class: i ? "num" : null }, c)))), h("tbody", null, rows.map((r, k) => h("tr", { style: `--i:${k}` }, r.map((c, i) => h("td", { class: i ? "num" : null }, c)))))));
const areaPicker = (route, area) => h("div", { class: "controls head-controls" }, select("Study area", data.areas.map((a) => [a.id, a.name]), area.id, (id) => (location.hash = `#/${route}/${id}`)), h("a", { class: "btn", href: "#/new" }, "New area"));
const sheet = (area, layer, options) => mapSheet(area, layer, options);

function savePoint(area, index) {
  if (Points.in(area).some((p) => p.index === index)) return toast("That point is already saved.");
  Points.add([{ id: uid(), area: area.id, index, name: `Point ${Points.all().length + 1}` }]);
  toast("Point saved on this device");
}

// ---------- tables shared by pages and the report
const zoneTable = (area, mask) => {
  const years = yearsOf(area), z = years.map((y) => geo.zonal(area, mask, y));
  const row = (name, get) => [name, ...z.map(get)];
  return table(["Measure", ...years], [
    row("Mean NDVI", (s) => fx(s.mean)),
    row("Median NDVI", (s) => fx(s.median)),
    row("Standard deviation", (s) => fx(s.sd)),
    row("Lowest / highest", (s) => `${fx(s.min, 2)} / ${fx(s.max, 2)}`),
    row("Vegetated share", (s) => pc(s.vegetated)),
    ...CLASSES.map((c, i) => row(c.name, (s) => km(s.classKm2[i]))),
    row("Clear view", (s) => pc(s.clear)),
  ]);
};
const transitionTable = (area, from, to, mask) => {
  const m = geo.transitions(area, from, to, mask);
  const max = Math.max(1e-9, ...m.flatMap((r, i) => r.filter((_, j) => j !== i)));
  return h("div", { class: "scroll" }, h("table", { class: "matrix" },
    h("caption", null, `Rows: class in ${from}. Columns: class in ${to}. Area in km².`),
    h("thead", null, h("tr", null, h("th", null, `${from} \\ ${to}`), CLASSES.map((c) => h("th", { class: "num" }, c.name)))),
    h("tbody", null, m.map((r, i) => h("tr", null, h("th", { scope: "row" }, CLASSES[i].name), r.map((v, j) => {
      const level = i === j ? 0 : Math.ceil((4 * v) / max);
      return h("td", { class: "num " + (i === j ? "same" : "m" + level) }, v < 0.005 ? "·" : v >= 100 ? Math.round(v) : v.toFixed(v >= 10 ? 1 : 2));
    }))))));
};
const transitionCsv = (area, from, to, mask) => toCsv([[`${from} to ${to} (km2)`, ...CLASSES.map((c) => c.name)], ...geo.transitions(area, from, to, mask).map((r, i) => [CLASSES[i].name, ...r.map((v) => v.toFixed(4))])]);
const zoneCsv = (area, zones) => toCsv([
  ["zone", "study_area", "year", "zone_km2", "clear_share", "mean_ndvi", "median_ndvi", "sd_ndvi", "min_ndvi", "max_ndvi", "vegetated_share", ...CLASSES.map((c) => slug(c.name).replace(/-/g, "_") + "_km2")],
  ...zones.flatMap((zone) => {
    const mask = geo.maskRings(area, zone.rings);
    return yearsOf(area).map((y) => {
      const s = geo.zonal(area, mask, y);
      return [zone.name, area.name, y, s.km2.toFixed(3), s.clear.toFixed(4), fx(s.mean, 4), fx(s.median, 4), fx(s.sd, 4), fx(s.min, 4), fx(s.max, 4), fx(s.vegetated, 4), ...s.classKm2.map((v) => v.toFixed(3))];
    });
  }),
]);
const zonesGeoJson = (area, zones) => JSON.stringify({ type: "FeatureCollection", features: zones.map((z) => {
  const properties = { name: z.name, study_area: area.name };
  const mask = geo.maskRings(area, z.rings);
  for (const y of yearsOf(area)) properties["mean_ndvi_" + y] = +geo.zonal(area, mask, y).mean.toFixed(4) || null;
  return { type: "Feature", properties, geometry: { type: "Polygon", coordinates: z.rings.map((r) => [...r, r[0]]) } };
}) }, null, 1);

// ---------- pages
function overview(root) {
  const focus = byId(data.areas.at(-1).custom ? data.areas.at(-1).id : "bay"), stage = h("div", null), years = yearsOf(focus);
  root.append(
    pageHead("Overview", `${data.areas.length} study areas. Built-in composites prepared ${data.generated}.`, h("a", { class: "btn primary", href: "#/new" }, "Add your own area"), h("a", { class: "btn", href: "#/area/" + focus.id }, "Open explorer")),
    h("div", { class: "stats" }, stat("Study areas", data.areas.length), stat("Areas of interest", known(Zones.all()).length), stat("Field points", known(Points.all()).length), stat("Scenes read", data.areas.reduce((s, a) => s + yearsOf(a).reduce((t, y) => t + a.years[y].scenes.length, 0), 0))),
    h("div", { class: "index" }, data.areas.map((a) => {
      const ys = yearsOf(a), first = ys[0], last = ys.at(-1), s = changeStats(a, first, last, 0.1);
      const thumb = paint(h("canvas", { "aria-hidden": "true" }), a, { kind: "photo", year: last });
      return h("a", { class: "index-card", href: "#/area/" + a.id, "data-reveal": "" },
        h("span", { class: "thumb" }, thumb),
        h("h3", null, a.name),
        h("span", { class: "muted" }, `${first} to ${last}${a.custom ? ", built by you" : ""}`),
        h("dl", null, h("dt", null, "Lost"), h("dd", { class: "neg" }, km(s.lostKm2)), h("dt", null, "Gained"), h("dd", { class: "pos" }, km(s.gainedKm2))));
    })),
    h("p", { class: "muted fine" }, "Lost and gained count land cells whose NDVI moved more than 0.1 between the first and latest season."),
    h("div", { class: "g-side" },
      card(focus.name, stage, legend(CLASSES)),
      card("Mean NDVI by year", lineChart({ labels: years, height: 300, format: (v) => v.toFixed(2), series: [{ name: focus.name, color: "var(--accent)", values: years.map((y) => focus.years[y].ndvi_mean) }] }), h("p", { class: "muted" }, "Single seasons, not a trend: rainfall and crop calendars move these values."))));
  keep(terrainStage(stage, focus, { kind: "ndvi", year: years.at(-1) }, { spin: 0.05 }));
  return done();
}

function explorer(root, [id]) {
  const a = byId(id), years = yearsOf(a), el = h("div", null), legendBox = h("div", null), shares = h("div", null);
  let kind = "photo", year = years.at(-1), from = years[0], threshold = 0.1, ctl;
  const layer = () => {
    const other = year === from ? (from === years.at(-1) ? years[0] : years.at(-1)) : year;
    if (kind === "change" || kind === "stack") return { kind, from: from < other ? from : other, to: from < other ? other : from, threshold };
    return kind === "height" ? { kind } : { kind, year };
  };
  const mine = () => Points.in(a).map((p) => p.index);
  const shapes = () => [...Zones.in(a).map((z) => ({ kind: "area", rings: z.rings })), ...Lines.in(a).map((l) => ({ kind: "line", coords: l.coords }))];
  const refresh = () => {
    ctl?.show(a, layer());
    ctl?.flyTo(kind === "stack" ? { dist: 30, pitch: 0.34, target: [0, 1.9, 0] } : { dist: 19, pitch: 0.72, target: [0, 0, 0] });
    legendBox.replaceChildren(legendFor(layer()));
    shares.replaceChildren(barList(classShares(a, year).map((value, i) => ({ name: CLASSES[i].name, value, color: rgb(CLASSES[i].color) })), { max: 1, format: pc }));
  };
  root.append(
    pageHead(a.name, `Season window ${a.window.join(" to ")} of each year. Click the terrain to keep a point.`, areaPicker("area", a)),
    card(null,
      h("div", { class: "controls" },
        segmented([["photo", "Natural colour"], ["ndvi", "Vegetation"], ["change", "Change"], ["height", "Elevation"], ["stack", "Layers apart"]], kind, (v) => ((kind = v), refresh()), "Layer"),
        yearSelect("Year", a, year, (v) => ((year = v), refresh())),
        yearSelect("Change since", a, from, (v) => ((from = v), refresh())),
        range("Height stretch", { min: 1, max: 20, step: 1, value: fitExaggeration(a) }, (v) => v + "×", (v) => ctl.exaggerate(v)),
        button("Save image", () => {
          if (!ctl.snapshot((b) => b && download(`${slug(a.name)}-${year}.png`, b, "image/png"))) toast("The 3D view is not ready yet.");
        })),
      el, legendBox),
    h("div", { class: "g2" },
      card("Land by class", shares),
      card("This season", table(["Year", "Mean NDVI", "Mean EVI", "Clear", "Scenes"], years.map((y) => [y, fx(a.years[y].ndvi_mean), fx(a.years[y].evi_mean), pc(a.years[y].coverage), a.years[y].scenes.length])))));
  ctl = keep(terrainStage(el, a, layer(), { pins: mine(), shapes: shapes(), onProbe: (i) => (savePoint(a, i), ctl.setPins(mine())) }));
  refresh();
  return done();
}

function compare(root, [id]) {
  const a = byId(id), years = yearsOf(a);
  let left = years[0], right = years.at(-1), split = 50, kind = "photo";
  const box = h("div", { class: "swipe", style: `--ratio:${a.widthKm / a.heightKm}` });
  const range_ = h("input", { type: "range", min: 0, max: 100, value: split, class: "swipe-range", "aria-label": "Divider position" });
  const handle = h("span", { class: "swipe-handle", "aria-hidden": "true" });
  const set = (v) => {
    split = v;
    const top = box.querySelectorAll("canvas")[1];
    if (top) top.style.clipPath = `inset(0 0 0 ${v}%)`;
    handle.style.left = v + "%";
  };
  range_.oninput = () => set(+range_.value);
  const draw = () => {
    const make = (y) => paint(h("canvas", { role: "img", "aria-label": `${a.name} ${y}`, style: `aspect-ratio:${a.widthKm}/${a.heightKm}` }), a, { kind, year: y });
    box.replaceChildren(make(left), make(right), h("span", { class: "tag l" }, left), h("span", { class: "tag r" }, right), handle, range_);
    set(split);
  };
  draw();
  const legendBox = h("div", null, legendFor({ kind }));
  root.append(
    pageHead("Compare years", a.name, areaPicker("compare", a)),
    card(null,
      h("div", { class: "controls" },
        segmented([["photo", "Natural colour"], ["ndvi", "Vegetation"]], kind, (v) => ((kind = v), draw(), legendBox.replaceChildren(legendFor({ kind }))), "Layer"),
        yearSelect("Left", a, left, (v) => ((left = v), draw())),
        yearSelect("Right", a, right, (v) => ((right = v), draw()))),
      box, legendBox));
}

function change(root, [id]) {
  const a = byId(id), years = yearsOf(a);
  const figures = h("div", null), hist = h("div", null), matrix = h("div", null), list = h("div", null), mapBox = h("div", null);
  let from = years[0], to = years.at(-1), threshold = 0.1, direction = "loss", minKm2 = Math.max(0.5, +(10 * geo.cellKm2(a)).toFixed(1)), picked = 0, patches = [];
  const map = sheet(a, { kind: "change", from, to, threshold }, { label: `Change map of ${a.name}`, onPick: (i) => {
    const k = patches.findIndex((p) => p.cells.includes(i));
    if (k >= 0) (picked = k), showPatches();
    else savePoint(a, i);
  } });
  mapBox.append(map.node);
  const showPatches = () => {
    const shown = patches.slice(0, 12);
    map.overlay(shown.map((p, k) => ({ kind: "patch", cells: p.cells, active: k === picked })));
    list.replaceChildren(!patches.length
      ? h("p", { class: "muted" }, "No connected patch is that large. Lower the minimum size or the threshold.")
      : h("div", null, h("p", { class: "muted" }, `${patches.length} patches. The ${shown.length} largest are outlined on the map.`), h("ol", { class: "patches" }, shown.map((p, k) => h("li", null, h("button", { type: "button", "aria-pressed": String(k === picked), onclick: () => ((picked = k), showPatches()) },
        h("b", null, km(p.km2)), h("span", null, place(p)), h("small", null, `mean ${p.mean > 0 ? "+" : ""}${p.mean.toFixed(2)}`)))))));
  };
  const draw = () => {
    if (from === to) toast("Pick two different years to see change.");
    const s = changeStats(a, from, to, threshold);
    map.paint({ kind: "change", from, to, threshold });
    patches = geo.hotspots(a, from, to, { threshold, direction, minKm2 });
    picked = 0;
    showPatches();
    figures.replaceChildren(h("div", { class: "stats" }, stat("Lost", 100 * s.lost, "pct1", km(s.lostKm2)), stat("Gained", 100 * s.gained, "pct1", km(s.gainedKm2)), stat("Little change", 100 * s.stable, "pct1"), stat("Mean difference", s.mean, "signed")));
    hist.replaceChildren(columns(s.hist.map((b, i) => ({ name: i % 4 ? "" : b.from.toFixed(1), value: b.share, color: b.from + 0.025 < -threshold ? "var(--neg)" : b.from + 0.025 > threshold ? "var(--pos)" : "var(--line-2)" })), { height: 180, format: pc }));
    matrix.replaceChildren(transitionTable(a, from, to));
  };
  const summary = () => {
    const s = changeStats(a, from, to, threshold);
    download(`${slug(a.name)}-change-${from}-${to}.csv`, toCsv([["area", "from", "to", "threshold", "lost_share", "lost_km2", "gained_share", "gained_km2", "mean_difference"], [a.name, from, to, threshold, s.lost.toFixed(4), s.lostKm2.toFixed(2), s.gained.toFixed(4), s.gainedKm2.toFixed(2), s.mean.toFixed(4)]]));
  };
  draw();
  root.append(
    pageHead("Change detection", a.name, areaPicker("change", a)),
    figures,
    h("div", { class: "g-side" },
      card("Change map", h("div", { class: "controls" },
        yearSelect("From", a, from, (v) => ((from = v), draw())),
        yearSelect("To", a, to, (v) => ((to = v), draw())),
        range("Threshold", { min: 0.02, max: 0.3, step: 0.01, value: threshold }, (v) => "±" + v.toFixed(2), (v) => ((threshold = v), draw()))), mapBox, legend(CHANGE)),
      card("Hotspots",
        h("div", { class: "controls" },
          segmented([["loss", "Loss"], ["gain", "Gain"]], direction, (v) => ((direction = v), draw()), "Direction"),
          select("Smallest patch", [...new Set([minKm2, 1, 5, 10, 25])].sort((x, y) => x - y).map((v) => [v, v + " km²"]), minKm2, (v) => ((minKm2 = +v), draw()))),
        list,
        h("div", { class: "row" }, button("Export patches (GeoJSON)", () => (patches.length ? download(`${slug(a.name)}-${direction}-patches-${from}-${to}.geojson`, JSON.stringify(geo.patchesGeoJson(a, patches, { from, to, threshold, direction })), "application/geo+json") : toast("There are no patches to export.")), "primary")))),
    card("Class transitions", matrix, h("div", { class: "row" }, button("Export matrix (CSV)", () => download(`${slug(a.name)}-transitions-${from}-${to}.csv`, transitionCsv(a, from, to))))),
    card("Spread of differences", hist, h("p", { class: "muted" }, "Each bar is a 0.05 step of NDVI difference; the ends collect everything beyond ±0.4."), h("div", { class: "row" }, button("Export summary (CSV)", summary))));
}

function zones(root, [id, zoneId]) {
  const a = byId(id), years = yearsOf(a);
  let active = zoneId || Zones.in(a)[0]?.id, layerKind = "photo", from = years[0], to = years.at(-1), drawing = false;
  const results = h("div", null), list = h("div", null), tools = h("div", { class: "controls" }), legendBox = h("div", null);
  const map = sheet(a, { kind: "photo", year: to }, { label: `Map of ${a.name} for drawing areas of interest` });
  const layer = () => (layerKind === "change" ? { kind: "change", from, to, threshold: 0.1 } : { kind: layerKind, year: to });
  const toolbar = () => tools.replaceChildren(...(drawing
    ? [button("Finish area", finish, "primary"), button("Undo corner", () => map.undo()), button("Cancel", () => stop()), h("p", { class: "muted", role: "status" }, "Click the map to place corners.")]
    : [button("Draw an area", () => ((drawing = true), map.draw("area"), toolbar()), "primary"),
       filePick("Upload GeoJSON or KML", ".geojson,.json,.kml", upload),
       segmented([["photo", "Natural"], ["ndvi", "Vegetation"], ["change", "Change"]], layerKind, (v) => ((layerKind = v), map.paint(layer()), legendBox.replaceChildren(legendFor(layer()))), "Map layer")]));
  const stop = () => ((drawing = false), map.draw(null), toolbar());
  const finish = () => {
    const ring = map.draft();
    if (ring.length < 3) return toast("An area needs at least three corners.");
    add([{ name: `Area ${Zones.all().length + 1}`, rings: [ring] }]);
    stop();
  };
  const add = (polygons) => {
    const inside = polygons.filter((p) => geo.maskRings(a, p.rings).some(Boolean));
    if (!inside.length) return toast(`Nothing there covers ${a.name}. Check the coordinates or pick another study area.`);
    const items = inside.map((p) => ({ id: uid(), area: a.id, name: p.name, rings: p.rings }));
    Zones.add(items);
    active = items[0].id;
    if (inside.length < polygons.length) toast(`${polygons.length - inside.length} polygons fall outside this study area and were skipped.`);
    else toast(items.length === 1 ? "Area saved on this device" : `${items.length} areas saved on this device`);
    show();
  };
  function upload(text, name) {
    const found = geo.parseVectors(text, name);
    if (!found.polygons.length) return toast("That file has no polygons. Lines belong on the Transect page and points under Field points.");
    add(found.polygons);
  }
  function show() {
    const mine = Zones.in(a);
    const zone = mine.find((z) => z.id === active) || mine[0];
    active = zone?.id;
    map.overlay(mine.map((z) => ({ kind: "area", rings: z.rings, active: z.id === active })));
    if (!zone) {
      list.replaceChildren();
      return results.replaceChildren(empty("No areas of interest yet", "Draw a boundary on the map, or upload a GeoJSON or KML file of your site, to get statistics for just that ground."));
    }
    list.replaceChildren(h("ul", { class: "chips" }, mine.map((z) => h("li", null, h("button", { type: "button", "aria-pressed": String(z.id === active), onclick: () => ((active = z.id), show()) }, z.name)))));
    const mask = geo.maskRings(a, zone.rings), now = geo.zonal(a, mask, to), before = geo.zonal(a, mask, from);
    const name = h("input", { type: "text", value: zone.name, maxlength: 60, "aria-label": "Area name", onchange: () => (Zones.update(zone.id, { name: name.value.trim() || zone.name }), show()) });
    const s = geo.transitions(a, from, to, mask);
    const moved = (test) => s.reduce((t, r, i) => t + r.reduce((u, v, j) => u + (test(i, j) ? v : 0), 0), 0);
    results.replaceChildren(
      card(null,
        h("div", { class: "row between" }, h("div", { class: "row" }, name, h("span", { class: "muted" }, `${km(now.km2)}, ${now.cells.toLocaleString("en-US")} cells`)),
          h("div", { class: "row" }, h("a", { class: "btn primary", href: `#/report/${a.id}/${zone.id}` }, "Report"), button("Delete", () => confirm(`Delete "${zone.name}"?`) && (Zones.remove(zone.id), (active = null), show()), "danger"))),
        now.cells < 30 ? h("p", { class: "warn" }, `Only ${now.cells} cells fall inside this area. Each cell is about ${Math.round(Math.sqrt(geo.cellKm2(a)) * 1000)} m wide, so treat these figures with caution.`) : null,
        h("div", { class: "stats" }, stat(`Mean NDVI ${to}`, now.mean || 0, "dec3"), stat(`Change since ${from}`, now.mean - before.mean || 0, "signed"), stat("Vegetated share", 100 * now.vegetated || 0, "pct1"), stat("Moved class", moved((i, j) => i !== j), "dec2", "km²")),
        zoneTable(a, mask),
        h("div", { class: "row" },
          button("Statistics (CSV)", () => download(`${slug(zone.name)}-statistics.csv`, zoneCsv(a, [zone]))),
          button("All areas (CSV)", () => download(`${slug(a.name)}-zones.csv`, zoneCsv(a, mine))),
          button("Boundaries (GeoJSON)", () => download(`${slug(a.name)}-zones.geojson`, zonesGeoJson(a, mine), "application/geo+json")))),
      card(`Class transitions inside ${zone.name}`, transitionTable(a, from, to, mask)));
  }
  toolbar();
  legendBox.append(legendFor(layer()));
  root.append(
    pageHead("Areas of interest", "Statistics for your own boundaries, year by year.", areaPicker("zones", a)),
    card(null, tools, h("div", { class: "controls" }, yearSelect("From", a, from, (v) => ((from = v), map.paint(layer()), show())), yearSelect("To", a, to, (v) => ((to = v), map.paint(layer()), show()))), map.node, legendBox, list),
    results);
  show();
}

function transect(root, [id]) {
  const a = byId(id), years = yearsOf(a), results = h("div", null), tools = h("div", { class: "controls" });
  let drawing = false, active = Lines.in(a)[0]?.id;
  const map = sheet(a, { kind: "photo", year: years.at(-1) }, { label: `Map of ${a.name} for drawing a transect` });
  const toolbar = () => tools.replaceChildren(...(drawing
    ? [button("Finish line", finish, "primary"), button("Undo point", () => map.undo()), button("Cancel", () => stop()), h("p", { class: "muted", role: "status" }, "Click the map along your transect.")]
    : [button("Draw a line", () => ((drawing = true), map.draw("line"), toolbar()), "primary"), filePick("Upload GeoJSON or KML", ".geojson,.json,.kml", upload)]));
  const stop = () => ((drawing = false), map.draw(null), toolbar());
  const finish = () => {
    const coords = map.draft();
    if (coords.length < 2) return toast("A line needs at least two points.");
    add([{ name: `Transect ${Lines.all().length + 1}`, coords }]);
    stop();
  };
  const add = (lines) => {
    const inside = lines.filter((l) => l.coords.length > 1 && l.coords.some((c) => geo.indexAt(a, ...c) >= 0));
    if (!inside.length) return toast(`No line there crosses ${a.name}.`);
    const items = inside.map((l) => ({ id: uid(), area: a.id, name: l.name, coords: l.coords }));
    Lines.add(items);
    active = items[0].id;
    show();
  };
  function upload(text, name) {
    const found = geo.parseVectors(text, name);
    if (!found.lines.length) return toast("That file has no lines.");
    add(found.lines);
  }
  function show() {
    const mine = Lines.in(a), line = mine.find((l) => l.id === active) || mine[0];
    active = line?.id;
    map.overlay(line ? [{ kind: "line", coords: line.coords }] : []);
    map.mark(null);
    if (!line) return results.replaceChildren(empty("No transect yet", "Draw a line across a slope, a river or a city edge to see elevation and vegetation along it."));
    const p = geo.profile(a, line.coords);
    const labels = p.rows.map((r) => r.km.toFixed(p.length < 10 ? 1 : 0));
    const at = h("p", { class: "readout", role: "status" }, "Move over a chart to read a position.");
    const hover = (i) => {
      const r = p.rows[i];
      at.textContent = `${r.km.toFixed(2)} km, ${place(r)}, ${r.metres === null ? "outside the area" : Math.round(r.metres) + " m"}. ` + years.map((y) => `${y}: ${r.ndvi[y] === null ? "–" : r.ndvi[y].toFixed(2)}`).join("  ");
      map.mark([r.lon, r.lat]);
    };
    const colours = ["var(--ink)", "var(--sea)", "var(--accent)", "var(--pos)", "var(--muted)", "var(--warn)"];
    results.replaceChildren(card(null,
      h("div", { class: "row between" },
        h("div", { class: "row" }, select("Line", mine.map((l) => [l.id, l.name]), line.id, (v) => ((active = v), show())), h("span", { class: "muted" }, `${p.length.toFixed(1)} km`)),
        h("div", { class: "row" },
          button("Profile (CSV)", () => download(`${slug(line.name)}-profile.csv`, toCsv([["distance_km", "lat", "lon", "elevation_m", ...years.map((y) => "ndvi_" + y)], ...p.rows.map((r) => [r.km.toFixed(3), r.lat.toFixed(5), r.lon.toFixed(5), r.metres === null ? "" : Math.round(r.metres), ...years.map((y) => r.ndvi[y] === null ? "" : r.ndvi[y].toFixed(3))])]))),
          button("Delete", () => confirm(`Delete "${line.name}"?`) && (Lines.remove(line.id), (active = null), show()), "danger"))),
      at,
      h("h3", null, "Elevation, metres"),
      lineChart({ labels, height: 190, dots: false, onHover: hover, format: (v) => Math.round(v), name: "Elevation along the transect", series: [{ name: "Elevation", color: "var(--ink)", values: p.rows.map((r) => r.metres) }] }),
      h("h3", null, "NDVI"),
      lineChart({ labels, height: 250, dots: false, onHover: hover, name: "NDVI along the transect", series: years.map((y, i) => ({ name: y, color: colours[i % colours.length], values: p.rows.map((r) => r.ndvi[y]) })) }),
      h("ul", { class: "legend" }, years.map((y, i) => h("li", null, h("i", { style: "background:" + colours[i % colours.length] }), y)))));
  }
  toolbar();
  root.append(pageHead("Transect profile", "Elevation and vegetation along a line you draw.", areaPicker("transect", a)), card(null, tools, map.node), results);
  show();
}

function points(root) {
  const holder = h("div", null);
  let target = data.areas[0].id;
  const values = (p) => {
    const a = byId(p.area);
    return yearsOf(a).map((y) => [y, a.years[y].grid[p.index]]);
  };
  const exportRows = (list) => {
    const years = [...new Set(list.flatMap((p) => yearsOf(byId(p.area))))].sort();
    return [["name", "study_area", "lat", "lon", "elevation_m", ...years.map((y) => "ndvi_" + y)], ...list.map((p) => {
      const a = byId(p.area), at = p.lat === undefined ? position(a, p.index) : p;
      return [p.name, a.name, at.lat.toFixed(5), at.lon.toFixed(5), Math.round(a.metres[p.index]), ...years.map((y) => (a.years[y] && !Number.isNaN(a.years[y].grid[p.index]) ? a.years[y].grid[p.index].toFixed(3) : ""))];
    })];
  };
  const upload = (text, name) => {
    const found = geo.parseVectors(text, name);
    if (!found.points.length) return toast("That file has no points. A CSV needs lat and lon columns.");
    const items = [];
    for (const p of found.points) {
      // the chosen area first, then any other area that covers the point
      const a = [byId(target), ...data.areas].find((x) => geo.indexAt(x, p.lon, p.lat) >= 0);
      if (a) items.push({ id: uid() + items.length, area: a.id, index: geo.indexAt(a, p.lon, p.lat), name: p.name, lat: p.lat, lon: p.lon });
    }
    const skipped = found.points.length - items.length + (found.skipped || 0);
    if (items.length) Points.add(items);
    toast(`${items.length} points added.` + (skipped ? ` ${skipped} skipped (outside every study area or unreadable).` : ""));
    draw();
  };
  const draw = () => {
    const list = known(Points.all());
    if (!list.length) return holder.replaceChildren(empty("No field points yet", "Upload a CSV with name, lat and lon columns (or a GeoJSON or KML of points), or click a place on any map.", h("a", { class: "btn primary", href: "#/area/bay" }, "Open explorer")));
    const geojson = () => JSON.stringify({ type: "FeatureCollection", features: list.map((p) => {
      const a = byId(p.area), at = p.lat === undefined ? position(a, p.index) : p;
      return { type: "Feature", properties: { name: p.name, study_area: a.name, ...Object.fromEntries(values(p).map(([y, v]) => ["ndvi_" + y, Number.isNaN(v) ? null : +v.toFixed(3)])) }, geometry: { type: "Point", coordinates: [+at.lon.toFixed(5), +at.lat.toFixed(5)] } };
    }) }, null, 1);
    holder.replaceChildren(
      h("div", { class: "row", style: "margin-bottom:14px" },
        button("Export CSV", () => download("field-points.csv", toCsv(exportRows(list))), "primary"),
        button("Export GeoJSON", () => download("field-points.geojson", geojson(), "application/geo+json")),
        button("Remove all", () => confirm(`Remove all ${list.length} points?`) && (store.set("greenline.points", []), draw()), "danger")),
      h("p", { class: "muted", style: "margin-bottom:12px" }, `${list.length} points.` + (list.length > 30 ? " The first 30 are shown; exports include all." : "")),
      h("div", { class: "g3" }, list.slice(0, 30).map((p) => {
        const a = byId(p.area), series = values(p), now = series.at(-1);
        const name = h("input", { type: "text", value: p.name, "aria-label": "Point name", maxlength: 60, onchange: () => Points.update(p.id, { name: name.value.trim() || p.name }) });
        return card(null, name,
          h("p", { class: "muted" }, `${a.name}. ${place(p.lat === undefined ? position(a, p.index) : p)}, ${Math.round(a.metres[p.index])} m.`),
          series.some(([, v]) => Number.isNaN(v)) ? h("p", null, series.map(([y, v]) => `${y}: ${Number.isNaN(v) ? "cloud" : v.toFixed(2)}`).join(", ")) : lineChart({ labels: series.map(([y]) => y), height: 180, format: (v) => v.toFixed(2), series: [{ name: "NDVI", color: "var(--accent)", values: series.map(([, v]) => v) }] }),
          h("p", null, Number.isNaN(now[1]) ? "No clear view in the latest season." : `${CLASSES[classAt(a, now[0], p.index)].name} in ${now[0]}.`),
          button("Remove", () => (Points.remove(p.id), draw())));
      })));
  };
  draw();
  root.append(pageHead("Field points", "NDVI through the years at your sample plots and sites. Saved on this device.",
    h("div", { class: "controls head-controls" }, select("Match uploads to", data.areas.map((a) => [a.id, a.name]), target, (v) => (target = v)), filePick("Upload CSV, GeoJSON or KML", ".csv,.txt,.geojson,.json,.kml", upload))), holder);
}

let job = null; // the area being built survives moving between pages
function newArea(root) {
  const thisYear = +data.generated.slice(0, 4);
  const input = (label, attrs) => {
    const i = h("input", { ...attrs, required: true });
    return [h("label", null, label, i), i];
  };
  const [nameL, name] = input("Name", { type: "text", maxlength: 60, placeholder: "Margalla Hills" });
  const [atL, at] = input("Centre: latitude, longitude", { type: "text", placeholder: "33.75, 73.05", inputmode: "text" });
  const [sizeL, size] = input("Side of the square, km", { type: "number", min: 6, max: 160, step: 1, value: 30 });
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].map((m, i) => [i + 1, m]);
  let from = 6, to = 8;
  const years = [];
  for (let y = LIMITS.firstYear; y <= thisYear; y++) years.push(y);
  const boxes = years.map((y) => h("input", { type: "checkbox", value: y, checked: y === thisYear - 7 || y === thisYear - 1 }));
  const status = h("div", { class: "progress", role: "status", "aria-live": "polite" });
  const submit = h("button", { type: "submit", class: "primary" }, "Build from Landsat");
  const cancel = button("Cancel", () => job?.abort.abort());
  const paintJob = () => {
    submit.disabled = !!job;
    cancel.hidden = !job;
    if (job) status.replaceChildren(h("p", null, job.text), h("div", { class: "meter" }, h("i", { style: `width:${Math.round(job.share * 100)}%` })));
  };
  const request = () => {
    const [lat, lon] = at.value.split(/[,;\s]+/).filter(Boolean).map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { error: "Enter the centre as two numbers, latitude then longitude." };
    const half = +size.value / 2;
    if (!(half > 0)) return { error: "Enter the side of the square in kilometres." };
    const dLat = half / 110.57, dLon = half / (111.32 * Math.cos((lat * Math.PI) / 180));
    const bbox = [lon - dLon, lat - dLat, lon + dLon, lat + dLat].map((v) => +v.toFixed(4));
    const req = { name: name.value.trim(), bbox, months: [+from, +to], years: boxes.filter((b) => b.checked).map((b) => +b.value) };
    return { ...req, error: !req.name ? "Give the area a name." : checkRequest(req) };
  };
  const form = h("form", { class: "newform", novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const req = request();
    if (req.error) return status.replaceChildren(h("p", { class: "warn" }, req.error));
    const mine = (job = { abort: new AbortController(), text: "Starting", share: 0 });
    paintJob();
    try {
      const area = await fetchArea(req, (text, share) => {
        Object.assign(mine, { text, share });
        document.querySelector(".progress p")?.replaceChildren(text);
        document.querySelector(".progress .meter i")?.style.setProperty("width", Math.round(share * 100) + "%");
      }, mine.abort.signal);
      data.areas.push(area);
      try {
        await saveArea(area);
        toast(`${area.name} is ready and saved on this device`);
      } catch {
        toast(`${area.name} is ready, but this browser would not store it. It will be gone after a reload.`);
      }
      job = null;
      location.hash = "#/area/" + area.id;
    } catch (err) {
      job = null;
      const text = mine.abort.signal.aborted ? "Cancelled." : err.message;
      if (status.isConnected) (status.replaceChildren(h("p", { class: "warn" }, text)), (submit.disabled = false), (cancel.hidden = true));
      else toast(text);
    }
  } },
    h("div", { class: "fields wide" }, nameL, atL, sizeL,
      select("Season from", months, from, (v) => (from = v)), select("Season to", months, to, (v) => (to = v))),
    h("fieldset", null, h("legend", null, `Years to compare (two to ${LIMITS.maxYears})`), h("div", { class: "years" }, years.map((y, i) => h("label", null, boxes[i], String(y))))),
    h("div", { class: "row" }, submit, cancel),
    status);
  const prefill = (text, file) => {
    const f = geo.parseVectors(text, file);
    const coords = [...f.polygons.flatMap((p) => p.rings.flat()), ...f.lines.flatMap((l) => l.coords), ...f.points.map((p) => [p.lon, p.lat])];
    const lons = coords.map((c) => c[0]), lats = coords.map((c) => c[1]);
    const [w, e, s, n] = [Math.min(...lons), Math.max(...lons), Math.min(...lats), Math.max(...lats)];
    const lat = (s + n) / 2;
    const side = Math.max((e - w) * 111.32 * Math.cos((lat * Math.PI) / 180), (n - s) * 110.57) * 1.15;
    at.value = `${lat.toFixed(4)}, ${((w + e) / 2).toFixed(4)}`;
    size.value = Math.min(160, Math.max(6, Math.ceil(side)));
    if (!name.value) name.value = (f.polygons[0]?.name || file.replace(/\.\w+$/, "")).slice(0, 60);
    toast(side > 160 ? "The file covers more than 160 km, so only its middle will be read." : "Centre and size filled from your file.");
  };
  const mine = data.areas.filter((a) => a.custom);
  const own = mine.length ? card("Your areas", table(["Area", "Years", "Built", ""], mine.map((a) => [h("a", { href: "#/area/" + a.id }, a.name), yearsOf(a).join(", "), a.built,
    button("Delete", async () => {
      if (!confirm(`Delete "${a.name}" with its saved points, boundaries and lines?`)) return;
      await deleteArea(a.id);
      data.areas.splice(data.areas.indexOf(a), 1);
      app.rerender();
    }, "danger")]))) : "";
  root.append(
    pageHead("New study area", "Pick any place on land. Your browser reads the Landsat 8 and 9 scenes and the Copernicus elevation directly from Microsoft Planetary Computer and builds the composites here. No account or key.", filePick("Fill from a boundary file", ".geojson,.json,.kml,.csv", prefill)),
    h("div", { class: "g-side" },
      card("Where and when", form),
      card("What you get",
        h("ul", { class: "plain" }, ["A 192 × 192 grid over your square, so a 30 km side gives cells of about 156 m.", "Natural colour, NDVI, EVI, water mask and elevation.", "The same tools as the built-in areas: 3D, compare, change, hotspots, zones, transects, points and GeoTIFF export."].map((t) => h("li", null, t))),
        h("p", { class: "muted" }, "Building usually takes one to two minutes. Cloudy places or seasons may have no usable scene."))),
    own);
  paintJob();
}

function exportsPage(root, [id]) {
  const a = byId(id), years = yearsOf(a);
  let year = years.at(-1), from = years[0];
  const tif = (file, values) => download(file, new Blob([geoTiff(a, values)], { type: "image/tiff" }), "image/tiff");
  const masked = (fn) => Float32Array.from({ length: a.n * a.n }, (_, i) => fn(i));
  const rows = [
    ["NDVI", "Float32, one season", () => tif(`${slug(a.name)}-ndvi-${year}.tif`, a.years[year].grid)],
    ["NDVI difference", "Float32, chosen year minus the earlier one, water empty", () => tif(`${slug(a.name)}-ndvi-change-${from}-${year}.tif`, masked((i) => (a.water[i] ? NaN : a.years[year].grid[i] - a.years[from].grid[i])))],
    ["Vegetation classes", "0 water, 1 built or bare, 2 sparse, 3 moderate, 4 dense", () => tif(`${slug(a.name)}-classes-${year}.tif`, masked((i) => (Number.isNaN(a.years[year].grid[i]) ? NaN : classAt(a, year, i))))],
    ["Elevation", "Float32 metres", () => tif(`${slug(a.name)}-elevation.tif`, a.metres)],
  ];
  const [w, s, e, n] = a.bbox;
  root.append(
    pageHead("Export to GIS", "Georeferenced rasters that open in QGIS, ArcGIS and GDAL.", areaPicker("export", a)),
    card("GeoTIFF",
      h("div", { class: "controls" }, yearSelect("Year", a, year, (v) => (year = v)), yearSelect("Difference from", a, from, (v) => (from = v))),
      h("ul", { class: "downloads" }, rows.map(([title, text, run]) => h("li", null, h("div", null, h("h3", null, title), h("p", { class: "muted" }, text)), button("Download .tif", run, "primary"))))),
    h("div", { class: "g2" },
      card("Grid", table(["Property", "Value"], [["Coordinate system", "WGS 84, EPSG:4326"], ["Size", `${a.n} × ${a.n}`], ["West, south", `${w}, ${s}`], ["East, north", `${e}, ${n}`], ["Cell size", `${((e - w) / a.n).toFixed(6)}° × ${((n - s) / a.n).toFixed(6)}°`], ["No data", String(NODATA)]])),
      card("Vectors and tables", h("ul", { class: "plain" },
        h("li", null, h("a", { href: "#/change/" + a.id }, "Change patches as GeoJSON, transition matrix as CSV")),
        h("li", null, h("a", { href: "#/zones/" + a.id }, "Zone statistics as CSV, boundaries as GeoJSON")),
        h("li", null, h("a", { href: "#/transect/" + a.id }, "Transect profile as CSV")),
        h("li", null, h("a", { href: "#/points" }, "Field points as CSV or GeoJSON")),
        h("li", null, h("a", { href: "#/report/" + a.id }, "Printable report of this study area"))))));
}

function report(root, [id, zoneId]) {
  const a = byId(id), years = yearsOf(a), first = years[0], last = years.at(-1);
  const zone = Zones.in(a).find((z) => z.id === zoneId);
  const mask = zone && geo.maskRings(a, zone.rings);
  const map = (layer, caption) => {
    const m = sheet(a, layer, { label: caption, readout: false });
    if (zone) m.overlay([{ kind: "area", rings: zone.rings, active: true }]);
    return h("div", null, h("h3", null, caption), m.node);
  };
  const s = changeStats(a, first, last, 0.1);
  const zs = zone && [geo.zonal(a, mask, first), geo.zonal(a, mask, last)];
  const patches = geo.hotspots(a, first, last, { mask, minKm2: zone ? geo.cellKm2(a) * 2 : Math.max(0.5, 10 * geo.cellKm2(a)) }).slice(0, 8);
  root.append(
    pageHead("Report", zone ? `${zone.name} in ${a.name}` : a.name, h("div", { class: "row" }, button("Print or save as PDF", () => print(), "primary"), h("a", { class: "btn", href: zone ? `#/zones/${a.id}/${zone.id}` : "#/area/" + a.id }, "Back"))),
    h("article", { class: "report" },
      h("header", null, h("h2", null, zone ? zone.name : a.name), h("p", null, `Vegetation change, ${first} to ${last}. ${a.name}. Prepared ${new Date().toISOString().slice(0, 10)}.`)),
      h("h3", null, "Summary"),
      h("p", null, zone
        ? `The area of interest covers ${km(zs[0].km2)}. Mean NDVI over land was ${fx(zs[0].mean)} in ${first} and ${fx(zs[1].mean)} in ${last}. Vegetated share (NDVI above 0.4) was ${pc(zs[0].vegetated)} and ${pc(zs[1].vegetated)}.`
        : `Between ${first} and ${last}, ${pc(s.lost)} of clear land cells (${km(s.lostKm2)}) lost more than 0.1 NDVI and ${pc(s.gained)} (${km(s.gainedKm2)}) gained more than 0.1. Mean difference ${s.mean >= 0 ? "+" : ""}${s.mean.toFixed(3)}.`),
      h("div", { class: "report-maps" }, map({ kind: "photo", year: first }, `Natural colour ${first}`), map({ kind: "photo", year: last }, `Natural colour ${last}`), map({ kind: "ndvi", year: last }, `Vegetation classes ${last}`), map({ kind: "change", from: first, to: last, threshold: 0.1 }, `Change ${first} to ${last}`)),
      legend(CLASSES), legend(CHANGE),
      h("h3", null, "Statistics by year"), zoneTable(a, mask),
      h("h3", null, "Class transitions"), transitionTable(a, first, last, mask),
      h("h3", null, "Largest patches of loss"),
      patches.length ? table(["Patch", "Area", "Mean change", "Centre"], patches.map((p, i) => [i + 1, km(p.km2), p.mean.toFixed(2), place(p)])) : h("p", null, "No connected patch of loss above the minimum size."),
      h("h3", null, "Method and limits"),
      h("p", null, `Landsat 8 and 9 Collection 2 Level-2 surface reflectance; median of the clearest scenes in the window ${a.window.join(" to ")}; cloud, shadow, cirrus and snow removed with the QA band; Copernicus GLO-30 elevation; grid ${a.n} × ${a.n}, about ${Math.round(Math.sqrt(geo.cellKm2(a)) * 1000)} m per cell. Classes are NDVI ranges, not a surveyed land-cover map. A difference between two seasons is not a trend and does not show a cause.`),
      h("h3", null, "Scenes"),
      years.map((y) => h("p", { class: "scenes" }, `${y}: ${a.years[y].scenes.join(", ")}`))));
}

function method(root) {
  root.append(pageHead("Method and sources", "How every number here is produced."),
    h("div", { class: "g2" },
      card("Processing", h("ol", null, ["Search Landsat 8 and 9 Collection 2 Level-2 scenes under 30% cloud in the season window.", "Keep the clearest scenes of every path and row.", "Mark cells the QA band flags as water.", "Scale digital numbers to surface reflectance (×0.0000275 − 0.2).", "Drop fill, cloud, shadow, cirrus and snow pixels using the QA band.", `Take the median on a ${data.size} × ${data.size} grid.`, "NDVI = (NIR − Red) / (NIR + Red). EVI adds the blue band to correct for haze."].map((t) => h("li", null, t)))),
      card("Limits", h("ul", null, ["Each cell averages an area 100 m to several hundred metres wide, so small parks and fields blend together.", "A few seasons cannot separate a trend from a wet or dry year.", "Classes are NDVI ranges, not a surveyed land-cover map.", "Lahore uses spring, so its values are not comparable with the summer areas.", "Zones are counted by cell centre, so a very small boundary has few cells."].map((t) => h("li", null, t)))),
      card("Sources", h("ul", null, h("li", null, "Landsat 8 and 9 imagery courtesy of the U.S. Geological Survey."), h("li", null, "Copernicus DEM GLO-30, produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA."), h("li", null, "Both read through the Microsoft Planetary Computer."))),
      card("Scenes", data.areas.map((a) => h("details", null, h("summary", null, a.name), yearsOf(a).map((y) => h("p", { class: "muted scenes" }, `${y}: ${a.years[y].scenes.join(", ")}`)))))));
}

const app = createApp({
  name: "Greenline",
  prefix: "greenline",
  mark: () => h("svg", { viewBox: "0 0 32 32" }, h("circle", { cx: 16, cy: 16, r: 14, class: "m-ring" }), h("path", { d: "M2.5 19c5-1 7-7 12-6s6 6 15 3", class: "m-line" }), h("circle", { cx: 22, cy: 9, r: 2.6, class: "m-dot" })),
  nav: [
    { path: "overview", label: "Overview" },
    { path: "area", label: "3D explorer" },
    { path: "compare", label: "Compare" },
    { path: "change", label: "Change" },
    { path: "zones", label: "Areas of interest" },
    { path: "transect", label: "Transect" },
    { path: "points", label: "Field points" },
    { path: "new", label: "New area" },
    { path: "export", label: "GIS export" },
    { path: "method", label: "Method" },
  ],
  routes: { overview, area: explorer, compare, change, zones, transect, points, new: newArea, export: exportsPage, report, method },
  search: () => [
    ...data.areas.flatMap((a) => [["area", "3D explorer"], ["compare", "Compare"], ["change", "Change"], ["zones", "Areas of interest"], ["report", "Report"]].map(([r, hint]) => ({ label: a.name, hint, run: () => (location.hash = `#/${r}/${a.id}`) }))),
    ...known(Zones.all()).map((z) => ({ label: z.name, hint: "Area of interest", run: () => (location.hash = `#/zones/${z.area}/${z.id}`) })),
    ...known(Points.all()).map((p) => ({ label: p.name, hint: "Field point", run: () => (location.hash = "#/points") })),
  ],
  notes: [
    { title: "Seasonal composites", text: "Each year is one season, not an annual average.", path: "method" },
    { title: "Lahore uses spring", text: "February to April, so compare it only with itself.", path: "method" },
    { title: "Your own areas", text: "Built in your browser from the same public scenes and kept on this device.", path: "new" },
  ],
  onClear: clearAreas,
});
if (reducedMotion()) document.documentElement.classList.add("still");
