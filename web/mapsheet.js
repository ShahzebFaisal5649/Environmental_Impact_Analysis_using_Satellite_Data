// A 2D map sheet: the grid painted on a canvas, vector overlays in SVG, a neatline with real
// coordinates, a scale bar, and tools for drawing areas and lines.
import { h } from "./kit.js";
import { paint, place, position } from "./data.js";
import { toGrid, fromGrid, outline } from "./geo.js";

const niceKm = (max) => [1000, 500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5].find((v) => v <= max) || 0.5;
const fmtLon = (v) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? "E" : "W"}`;
const fmtLat = (v) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? "N" : "S"}`;

export function mapSheet(area, layer, { label = "Map", onPick, readout = true } = {}) {
  const n = area.n;
  const canvas = paint(h("canvas", { role: "img", "aria-label": label }), area, layer);
  const svg = h("svg", { viewBox: `0 0 ${n} ${n}`, preserveAspectRatio: "none", "aria-hidden": "true" });
  const at = h("span", { class: "sheet-at" }, "");
  const frame = h("div", { class: "sheet-frame", style: `aspect-ratio:${area.widthKm}/${area.heightKm}` }, canvas, svg);
  const [w, s, e, north] = area.bbox;
  const km = niceKm(area.widthKm / 4);
  const node = h("figure", { class: "sheet", style: `--ratio:${(area.widthKm / area.heightKm).toFixed(4)}` },
    h("div", { class: "sheet-lon" }, h("span", null, fmtLon(w)), h("span", null, fmtLon((w + e) / 2)), h("span", null, fmtLon(e))),
    h("div", { class: "sheet-body" },
      h("div", { class: "sheet-lat" }, h("span", null, fmtLat(north)), h("span", null, fmtLat((s + north) / 2)), h("span", null, fmtLat(s))),
      frame),
    h("figcaption", null,
      h("span", { class: "scalebar" }, h("i", { style: `width:${((100 * km) / area.widthKm).toFixed(2)}%` }), h("b", null, `${km} km`)),
      at,
      h("span", { class: "north", title: "North is up" }, h("svg", { viewBox: "0 0 20 26" }, h("path", { d: "M10 1l7 20-7-5-7 5z" })), "N")));

  let shapes = [], draft = null, marker = null;
  const ringPath = (ring) => ring.map((p, i) => `${i ? "L" : "M"}${toGrid(area, p).map((v) => v.toFixed(2)).join(",")}`).join("");
  const dot = ([x, y], cls) => h("path", { class: cls, d: `M${x},${y}h0.01` }); // round caps keep dots circular at any aspect
  function redraw() {
    const nodes = [];
    for (const o of shapes) {
      if (o.kind === "area") nodes.push(h("path", { class: "ov-area" + (o.active ? " on" : ""), d: o.rings.map((r) => ringPath(r) + "Z").join(""), "fill-rule": "evenodd" }));
      else if (o.kind === "line") nodes.push(h("path", { class: "ov-line", d: ringPath(o.coords) }), ...o.coords.map((p) => dot(toGrid(area, p), "ov-node")));
      else if (o.kind === "patch") nodes.push(h("path", { class: "ov-patch" + (o.active ? " on" : ""), d: outline(o.cells, n).map((r) => "M" + r.map((p) => p.join(",")).join("L") + "Z").join("") }));
      else if (o.kind === "point") nodes.push(dot([(o.index % n) + 0.5, Math.floor(o.index / n) + 0.5], "ov-point"));
    }
    if (draft?.coords.length) {
      const d = ringPath(draft.coords) + (draft.kind === "area" && draft.coords.length > 2 ? "Z" : "");
      nodes.push(h("path", { class: "ov-draft", d }), ...draft.coords.map((p) => dot(toGrid(area, p), "ov-node")));
    }
    if (marker) nodes.push(dot(toGrid(area, marker), "ov-marker"));
    svg.replaceChildren(...nodes);
  }

  const cellAt = (e) => {
    const r = frame.getBoundingClientRect();
    const fx = Math.max(0, Math.min(0.999999, (e.clientX - r.left - frame.clientLeft) / frame.clientWidth));
    const fy = Math.max(0, Math.min(0.999999, (e.clientY - r.top - frame.clientTop) / frame.clientHeight));
    return { coord: fromGrid(area, fx * n, fy * n), index: Math.floor(fy * n) * n + Math.floor(fx * n) };
  };
  if (readout) {
    frame.onpointermove = (e) => {
      const i = cellAt(e).index, v = layer.year ? area.years[layer.year].grid[i] : NaN;
      at.textContent = place(position(area, i)) + (Number.isNaN(v) ? "" : `  NDVI ${v.toFixed(2)}`) + `  ${Math.round(area.metres[i])} m`;
    };
    frame.onpointerleave = () => (at.textContent = "");
  }
  frame.onclick = (e) => {
    const hit = cellAt(e);
    if (draft) {
      draft.coords.push(hit.coord);
      redraw();
      draft.onChange?.(draft.coords);
    } else onPick?.(hit.index, hit.coord);
  };

  return {
    node, frame, canvas,
    paint(next) {
      layer = next;
      paint(canvas, area, layer);
    },
    overlay(list) {
      shapes = list;
      redraw();
    },
    draw(kind, onChange) {
      draft = kind ? { kind, coords: [], onChange } : null;
      frame.classList.toggle("drawing", !!draft);
      redraw();
    },
    undo() {
      draft?.coords.pop();
      redraw();
      draft?.onChange?.(draft.coords);
    },
    draft: () => draft?.coords || [],
    mark(coord) {
      marker = coord;
      redraw();
    },
  };
}
