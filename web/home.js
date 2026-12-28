import { h, loadJson } from "./kit.js";
import { landing } from "./landing.js";
import { prepare, changeStats, classShares } from "./data.js";
import { terrainStage } from "./scenes.js";

const data = prepare(await loadJson("data.json"));
const [bay, kansas, lahore] = ["bay", "kansas", "lahore"].map((id) => data.areas.find((a) => a.id === id));
const [first, last] = [data.years[0], data.years.at(-1)];
const pc = (v) => (v > 0 && v < 0.01 ? "under 1%" : (100 * v).toFixed(0) + "%");

const steps = [
  { title: "Start with the ground", text: "Real elevation for the San Francisco Bay Area, heights stretched six times so the ridges read.", area: bay, layer: { kind: "height" }, view: { yaw: -0.35, pitch: 0.72, dist: 19 } },
  { title: `One summer, ${first}`, text: "Each pixel is the middle value of the clearest Landsat passes, then sorted from water to dense vegetation.", area: bay, layer: { kind: "ndvi", year: first }, view: { yaw: 0.25, pitch: 0.62, dist: 17 } },
  (() => {
    const s = changeStats(bay, first, last, 0.1);
    return { title: `What changed by ${last}`, text: `${pc(s.lost)} of the area lost more than 0.1 NDVI and ${pc(s.gained)} gained that much. Orange is loss.`, area: bay, layer: { kind: "change", from: first, to: last, threshold: 0.1 }, view: { yaw: 0.7, pitch: 0.85, dist: 17 } };
  })(),
  { title: "Flat land, sharp pattern", text: "On the Kansas and Oklahoma plains the irrigation circles show from 700 kilometres up.", area: kansas, layer: { kind: "ndvi", year: last }, view: { yaw: 0, pitch: 1.1, dist: 15 } },
];
document.getElementById("steps").append(...steps.map((s) => h("div", { class: "step" }, h("h3", null, s.title), h("p", null, s.text))));
document.getElementById("table").append(h("table", null,
  h("thead", null, h("tr", null, h("th", null, "Area"), data.years.map((y) => h("th", { class: "num" }, y)))),
  h("tbody", null, data.areas.map((a) => h("tr", null, h("td", null, h("a", { href: "app.html#/area/" + a.id }, a.name)), data.years.map((y) => h("td", { class: "num" }, pc(a.years[y].vegetated))))))));
terrainStage(document.getElementById("hero"), bay, { kind: "ndvi", year: last }, { spin: 0.05, shift: 0.24, dist: 21 });
const tour = terrainStage(document.getElementById("tour"), steps[0].area, steps[0].layer);
landing({
  onStep: (i) => {
    tour.show(steps[i].area, steps[i].layer);
    tour.flyTo(steps[i].view);
  },
});
