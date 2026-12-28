import { h, store, toast, stat, card, pageHead, empty, segmented, lineChart, barList, columns, download, toCsv, loadJson, createApp } from "./kit.js";
import { prepare, paint, position, place, changeStats, classShares, classAt, CLASSES, CHANGE, HEIGHT } from "./data.js";
import { terrainStage, legendItems } from "./scenes.js";

const data = prepare(await loadJson("data.json"));
const years = data.years, first = years[0], last = years.at(-1);
const byId = (id) => data.areas.find((a) => a.id === id) || data.areas[0];
const pc = (v) => (100 * v).toFixed(1) + "%";
const km = (v) => Math.round(v).toLocaleString("en-US") + " km²";
const points = () => store.get("greenline.points", []);

let live = [];
const keep = (c) => (live.push(c), c);
const done = () => () => (live.forEach((c) => c.dispose()), (live = []));
const select = (label, options, value, onchange) => {
  const s = h("select", { onchange: () => onchange(s.value) }, options.map(([v, t]) => h("option", { value: v }, t)));
  s.value = value;
  return h("label", null, label, s);
};
const range = (label, attrs, fmt, onchange) => {
  const out = h("span", { class: "muted" }, fmt(+attrs.value));
  const input = h("input", { type: "range", ...attrs, "aria-label": label, oninput: () => ((out.textContent = fmt(+input.value)), onchange(+input.value)) });
  return h("label", null, h("span", null, label + " ", out), input);
};
const legend = (items) => h("ul", { class: "legend" }, items.map((c) => h("li", null, h("i", { style: "background:" + c.css }), c.name)));
const legendFor = (layer) => legend(layer.kind === "change" ? legendItems(CHANGE) : layer.kind === "height" ? legendItems(HEIGHT.map((color, i) => ({ color, name: ["Low", "", "Middle", "", "High"][i] }))) : legendItems(CLASSES));
const table = (head, rows) => h("div", { class: "scroll" }, h("table", null, h("thead", null, h("tr", null, head.map((c, i) => h("th", { class: i ? "num" : null }, c)))), h("tbody", null, rows.map((r, k) => h("tr", { style: `--i:${k}` }, r.map((c, i) => h("td", { class: i ? "num" : null }, c)))))));
const areaPicker = (route, area) => h("div", { class: "row" }, segmented(data.areas.map((a) => [a.id, a.id === "kansas" ? "Kansas" : a.id === "bay" ? "Bay Area" : "Lahore"]), area.id, (id) => (location.hash = `#/${route}/${id}`), "Area"));
const mapCanvas = (area, layer, onPick, label) => {
  const c = paint(h("canvas", { class: "map", role: "img", "aria-label": label, style: `aspect-ratio:${area.widthKm}/${area.heightKm}` }), area, layer);
  if (onPick) c.onclick = (e) => {
    const r = c.getBoundingClientRect();
    onPick(Math.min(area.n - 1, Math.floor(((e.clientY - r.top) / r.height) * area.n)) * area.n + Math.min(area.n - 1, Math.floor(((e.clientX - r.left) / r.width) * area.n)));
  };
  return c;
};

function savePoint(area, index) {
  const list = points();
  if (list.some((p) => p.area === area.id && p.index === index)) return toast("That point is already saved.");
  store.set("greenline.points", [...list, { id: Date.now().toString(36), area: area.id, index, name: `Point ${list.length + 1}` }]);
  toast("Point saved on this device");
}

function overview(root) {
  const el = h("div", null), focus = byId("bay");
  root.append(
    pageHead("Overview", `${data.areas.length} areas, ${years.join(", ")}. Built ${data.generated}.`, h("a", { class: "btn primary", href: "#/area/bay" }, "Open explorer")),
    h("div", { class: "stats" }, stat("Areas", data.areas.length), stat("Scenes used", data.areas.reduce((s, a) => s + years.reduce((t, y) => t + a.years[y].scenes.length, 0), 0)), stat("Ground covered", Math.round(data.areas.reduce((s, a) => s + a.widthKm * a.heightKm, 0)), "int", "km²"), stat("Saved points", points().length)),
    card(`Change from ${first} to ${last}`, table(["Area", `Vegetated ${first}`, `Vegetated ${last}`, "Lost", "Gained"], data.areas.map((a) => {
      const s = changeStats(a, first, last, 0.1);
      return [h("a", { href: "#/area/" + a.id }, a.name), pc(a.years[first].vegetated), pc(a.years[last].vegetated), h("span", { class: "neg" }, km(s.lostKm2)), h("span", { class: "pos" }, km(s.gainedKm2))];
    })), h("p", { class: "muted" }, "Water is left out. Lost and gained count pixels that moved more than 0.1 NDVI.")),
    h("div", { class: "g-side" },
      card(focus.name, el, legend(legendItems(CLASSES))),
      card("Mean NDVI by year", lineChart({ labels: years, height: 260, format: (v) => v.toFixed(2), series: data.areas.map((a, i) => ({ name: a.name, color: ["var(--accent)", "var(--neg)", "var(--ink)"][i], values: years.map((y) => a.years[y].ndvi_mean) })) }), h("p", { class: "muted" }, "Lahore is measured in February to April, the others June to August. Three single seasons are not a trend: rainfall and crop calendars move these values."))));
  keep(terrainStage(el, focus, { kind: "ndvi", year: last }, { spin: 0.05 }));
  return done();
}

function area(root, [id]) {
  const a = byId(id), el = h("div", null), legendBox = h("div", null), shares = h("div", null);
  let kind = "ndvi", year = last, from = first, threshold = 0.1, ctl;
  const layer = () => (kind === "change" ? { kind, from, to: year === from ? last : year, threshold } : kind === "height" ? { kind } : { kind, year });
  const mine = () => points().filter((p) => p.area === a.id).map((p) => p.index);
  const refresh = () => {
    ctl?.show(a, layer());
    legendBox.replaceChildren(legendFor(layer()));
    shares.replaceChildren(barList(classShares(a, year).map((value, i) => ({ name: CLASSES[i].name, value, color: `rgb(${CLASSES[i].color})` })), { max: 1, format: pc }));
  };
  root.append(
    pageHead(a.name, `Window ${a.window.join(" to ")} each year. Click the terrain to save a point.`, areaPicker("area", a)),
    card(null,
      h("div", { class: "controls" },
        segmented([["ndvi", "Vegetation"], ["change", "Change"], ["height", "Elevation"]], kind, (v) => ((kind = v), refresh()), "Layer"),
        select("Year", years.map((y) => [y, y]), year, (v) => ((year = v), refresh())),
        select("Change since", years.map((y) => [y, y]), from, (v) => ((from = v), refresh())),
        range("Height stretch", { min: 1, max: 20, step: 1, value: 6 }, (v) => v + "×", (v) => ctl.exaggerate(v)),
        h("button", { type: "button", onclick: () => { const c = el.querySelector("canvas"); ctl.refresh(); requestAnimationFrame(() => c.toBlob((b) => b && download(`${a.id}-${year}.png`, b, "image/png"))); } }, "Save image")),
      el, legendBox),
    h("div", { class: "g2" },
      card("Land by class", shares),
      card("This season", table(["Year", "Mean NDVI", "Mean EVI", "Clear", "Scenes"], years.map((y) => [y, a.years[y].ndvi_mean.toFixed(3), a.years[y].evi_mean.toFixed(3), pc(a.years[y].coverage), a.years[y].scenes.length])))));
  ctl = keep(terrainStage(el, a, layer(), { pins: mine(), onProbe: (i) => (savePoint(a, i), ctl.setPins(mine())) }));
  refresh();
  return done();
}

function compare(root, [id]) {
  const a = byId(id);
  let left = first, right = last, split = 50;
  const box = h("div", { class: "swipe" });
  const draw = () => {
    const l = mapCanvas(a, { kind: "ndvi", year: left }, null, `${a.name} ${left}`), r = mapCanvas(a, { kind: "ndvi", year: right }, null, `${a.name} ${right}`);
    r.style.clipPath = `inset(0 0 0 ${split}%)`;
    box.replaceChildren(l, r, h("span", { class: "tag", style: "left:8px" }, left), h("span", { class: "tag", style: "right:8px" }, right));
  };
  draw();
  root.append(
    pageHead("Compare years", a.name, areaPicker("compare", a)),
    card(null,
      h("div", { class: "controls" }, select("Left", years.map((y) => [y, y]), left, (v) => ((left = v), draw())), select("Right", years.map((y) => [y, y]), right, (v) => ((right = v), draw())),
        range("Divider", { min: 0, max: 100, step: 1, value: split }, (v) => v + "%", (v) => ((split = v), (box.querySelectorAll("canvas")[1].style.clipPath = `inset(0 0 0 ${v}%)`)))),
      h("div", { style: "max-width:760px;margin:auto" }, box), legend(legendItems(CLASSES))));
  return done();
}

function change(root, [id]) {
  const a = byId(id), box = h("div", null), figures = h("div", null), hist = h("div", null);
  let from = first, to = last, threshold = 0.1;
  const draw = () => {
    const s = changeStats(a, from, to, threshold);
    box.replaceChildren(mapCanvas(a, { kind: "change", from, to, threshold }, (i) => savePoint(a, i), `Change map of ${a.name}`));
    figures.replaceChildren(h("div", { class: "stats" }, stat("Lost", 100 * s.lost, "pct1", km(s.lostKm2)), stat("Gained", 100 * s.gained, "pct1", km(s.gainedKm2)), stat("Little change", 100 * s.stable, "pct1"), stat("Mean difference", s.mean, "signed")));
    hist.replaceChildren(columns(s.hist.map((b, i) => ({ name: i % 4 ? "" : b.from.toFixed(1), value: b.share, color: b.from + 0.025 < -threshold ? "var(--neg)" : b.from + 0.025 > threshold ? "var(--pos)" : "var(--line-2)" })), { height: 180, format: pc }));
  };
  draw();
  root.append(
    pageHead("Change detection", a.name, areaPicker("change", a)),
    figures,
    h("div", { class: "g-side" },
      card("Change map", h("div", { class: "controls" }, select("From", years.map((y) => [y, y]), from, (v) => ((from = v), draw())), select("To", years.map((y) => [y, y]), to, (v) => ((to = v), draw())), range("Threshold", { min: 0.02, max: 0.3, step: 0.01, value: threshold }, (v) => "±" + v.toFixed(2), (v) => ((threshold = v), draw()))), box, legend(legendItems(CHANGE))),
      card("Spread of differences", hist, h("p", { class: "muted" }, "Each bar is a 0.05 step of NDVI difference; the ends collect everything beyond ±0.4."), h("button", { type: "button", onclick: () => {
        const s = changeStats(a, from, to, threshold);
        download(`${a.id}-change-${from}-${to}.csv`, toCsv([["area", "from", "to", "threshold", "lost_share", "lost_km2", "gained_share", "gained_km2", "mean_difference"], [a.name, from, to, threshold, s.lost.toFixed(4), s.lostKm2.toFixed(1), s.gained.toFixed(4), s.gainedKm2.toFixed(1), s.mean.toFixed(4)]]));
      } }, "Export summary CSV"))));
  return done();
}

function watched(root) {
  const holder = h("div", null);
  const draw = () => {
    const list = points();
    if (!list.length) return holder.replaceChildren(empty("No watched points yet", "Click a place in the 3D explorer or on a change map and it appears here.", h("a", { class: "btn primary", href: "#/area/bay" }, "Open explorer")));
    const update = (id, patch) => store.set("greenline.points", points().map((p) => (p.id === id ? { ...p, ...patch } : p)));
    holder.replaceChildren(
      h("div", { class: "row", style: "margin-bottom:12px" }, h("button", { type: "button", onclick: () => download("watched-points.csv", toCsv([["name", "area", "lat", "lon", ...years.map((y) => "ndvi_" + y)], ...list.map((p) => { const a = byId(p.area), at = position(a, p.index); return [p.name, a.name, at.lat.toFixed(5), at.lon.toFixed(5), ...years.map((y) => (Number.isNaN(a.years[y].grid[p.index]) ? "" : a.years[y].grid[p.index].toFixed(3)))]; })])) }, "Export CSV")),
      h("div", { class: "g3" }, list.map((p) => {
        const a = byId(p.area), values = years.map((y) => a.years[y].grid[p.index]), now = values.at(-1);
        const name = h("input", { type: "text", value: p.name, "aria-label": "Point name", maxlength: 60, onchange: () => update(p.id, { name: name.value.trim() || p.name }) });
        return card(null, name,
          h("p", { class: "muted" }, `${a.name}. ${place(position(a, p.index))}, ${Math.round(a.metres[p.index])} m.`),
          values.some(Number.isNaN) ? h("p", null, years.map((y, i) => `${y}: ${Number.isNaN(values[i]) ? "cloud" : values[i].toFixed(2)}`).join(", ")) : lineChart({ labels: years, height: 140, format: (v) => v.toFixed(2), series: [{ name: "NDVI", color: "var(--accent)", values }] }),
          h("p", null, Number.isNaN(now) ? "No clear view in the latest season." : `${CLASSES[classAt(a, last, p.index)].name} in ${last}.`),
          h("button", { type: "button", onclick: () => (store.set("greenline.points", points().filter((x) => x.id !== p.id)), draw()) }, "Remove"));
      })));
  };
  draw();
  root.append(pageHead("Watched points", "NDVI through the years for places you picked. Kept on this device."), holder);
}

function method(root) {
  root.append(pageHead("Method and sources", "How every number here is produced."),
    h("div", { class: "g2" },
      card("Processing", h("ol", null, ["Search Landsat 8 and 9 Collection 2 Level-2 scenes under 30% cloud in the season window.", "Keep the clearest scenes of every path and row.", "Mark cells the QA band flags as water.", "Scale digital numbers to surface reflectance (×0.0000275 − 0.2).", "Drop fill, cloud, shadow, cirrus and snow pixels using the QA band.", `Take the median and resample to a ${data.size} × ${data.size} grid.`, "NDVI = (NIR − Red) / (NIR + Red). EVI adds the blue band to correct for haze."].map((t) => h("li", null, t)))),
      card("Limits", h("ul", null, ["Each cell averages several hundred metres, so small parks and fields blend together.", "Three seasons cannot separate a trend from a wet or dry year.", "Classes are NDVI ranges, not a surveyed land-cover map.", "Lahore uses spring, so its values are not comparable with the summer areas."].map((t) => h("li", null, t)))),
      card("Errors fixed in the original notebook", h("ul", null, ["It used a retired Landsat collection.", "EVI was computed on unscaled values and reached the hundreds.", "Sampling a median image without a scale returned only two values.", "The change map opened over California while the area was in Kansas.", "Time-lapse frames were never added to the map."].map((t) => h("li", null, t)))),
      card("Scenes", data.areas.map((a) => h("details", null, h("summary", null, a.name), years.map((y) => h("p", { class: "muted", style: "overflow-wrap:anywhere" }, `${y}: ${a.years[y].scenes.join(", ")}`)))))));
}

createApp({
  name: "Greenline",
  prefix: "greenline",
  mark: () => h("svg", { viewBox: "0 0 32 32" }, h("rect", { width: 32, height: 32, rx: 3, fill: "#405c17" }), h("path", { d: "M4 24l8-11 5 6 4-5 7 10z", fill: "#fff" })),
  nav: [
    { path: "overview", label: "Overview", icon: "home" },
    { group: "Analysis" },
    { path: "area", label: "3D explorer", icon: "cube" },
    { path: "compare", label: "Compare years", icon: "image" },
    { path: "change", label: "Change detection", icon: "chart" },
    { group: "Your work" },
    { path: "points", label: "Watched points", icon: "pin" },
    { group: "About" },
    { path: "method", label: "Method", icon: "info" },
  ],
  routes: { overview, area, compare, change, points: watched, method },
  search: () => [
    ...data.areas.flatMap((a) => [["area", "3D explorer"], ["compare", "Compare"], ["change", "Change"]].map(([r, hint]) => ({ label: a.name, hint, run: () => (location.hash = `#/${r}/${a.id}`) }))),
    ...points().map((p) => ({ label: p.name, hint: "Watched point", run: () => (location.hash = "#/points") })),
  ],
  notes: [
    { title: "Seasonal composites", text: "Each year is one season, not an annual average.", path: "method" },
    { title: "Lahore uses spring", text: "February to April, so compare it only with itself.", path: "method" },
  ],
});
