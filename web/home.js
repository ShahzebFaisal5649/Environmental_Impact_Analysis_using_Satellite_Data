import { h, loadJson } from "./kit.js";
import { landing } from "./landing.js";
import { prepare, changeStats, loadPhotos, yearsOf } from "./data.js";
import { terrainStage } from "./scenes.js";

const data = prepare(await loadJson("data.json"));
const [bay, kansas] = ["bay", "kansas"].map((id) => data.areas.find((a) => a.id === id));
await Promise.all([loadPhotos(bay), loadPhotos(kansas)]);
const years = yearsOf(bay), first = years[0], last = years.at(-1);
const pc = (v) => (v > 0 && v < 0.01 ? "under 1%" : (100 * v).toFixed(0) + "%");
const change = changeStats(bay, first, last, 0.1);
const flat = { dist: 18, pitch: 0.72, target: [0, 0, 0] };

const steps = [
  { title: "Start with the ground", text: "Real elevation for the San Francisco Bay Area, heights stretched six times so the ridges read.", area: bay, layer: { kind: "height" }, view: { ...flat, yaw: -0.35 } },
  { title: `One summer, ${first}`, text: "Red, green and blue from the middle value of the clearest Landsat passes. This is the ground as an eye would see it.", area: bay, layer: { kind: "photo", year: first }, view: { ...flat, yaw: 0.2, pitch: 0.66 } },
  { title: "Read the vegetation", text: "The near-infrared band gives NDVI, sorted here from water to dense cover.", area: bay, layer: { kind: "ndvi", year: first }, view: { ...flat, yaw: 0.45, pitch: 0.62 } },
  { title: `What changed by ${last}`, text: `${pc(change.lost)} of clear land lost more than 0.1 NDVI and ${pc(change.gained)} gained that much. Coral is loss, green is gain.`, area: bay, layer: { kind: "change", from: first, to: last, threshold: 0.1 }, view: { ...flat, yaw: 0.7, pitch: 0.85 } },
  { title: "Lift the layers apart", text: "Natural colour, vegetation classes and change sit on the same grid, so every cell lines up.", area: bay, layer: { kind: "stack", from: first, to: last }, view: { yaw: -0.55, pitch: 0.34, dist: 27, target: [0, 1.9, 0] } },
  { title: "Flat land, sharp pattern", text: "On the Kansas and Oklahoma plains the irrigation circles show from 700 kilometres up.", area: kansas, layer: { kind: "photo", year: last }, view: { ...flat, yaw: 0, pitch: 1.1, dist: 14 } },
];
document.getElementById("steps").append(...steps.map((s, i) => h("div", { class: "step" }, h("small", null, `Sheet ${i + 1} of ${steps.length}`), h("h3", null, s.title), h("p", null, s.text))));
document.getElementById("table").append(h("table", null,
  h("thead", null, h("tr", null, h("th", null, "Area"), years.map((y) => h("th", { class: "num" }, y)))),
  h("tbody", null, data.areas.map((a) => h("tr", null, h("td", null, h("a", { href: "app.html#/area/" + a.id }, a.name)), years.map((y) => h("td", { class: "num" }, pc(a.years[y].vegetated))))))));
terrainStage(document.getElementById("hero"), bay, { kind: "photo", year: last }, { scan: true, shift: 0.23, dist: 25, pitch: 0.5, yaw: -0.62, target: [0, 0.9, 0], fit: innerWidth > 860 ? 1.45 : 1.02, label: "A Landsat pass over the Bay Area turning natural colour into a vegetation map" });
const tour = terrainStage(document.getElementById("tour"), steps[0].area, steps[0].layer, { dist: 18 });
landing({
  onStep: (i) => {
    tour.show(steps[i].area, steps[i].layer);
    tour.flyTo(steps[i].view);
  },
});
