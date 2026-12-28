// Decoding, classification and painting of the composite grids in data.json.
export const CLASSES = [
  { name: "Water", max: 0, color: [52, 102, 134] },
  { name: "Built or bare", max: 0.2, color: [176, 160, 135] },
  { name: "Sparse", max: 0.4, color: [206, 190, 96] },
  { name: "Moderate", max: 0.6, color: [122, 158, 58] },
  { name: "Dense", max: 2, color: [38, 102, 46] },
];
export const CHANGE = [
  { name: "Lost vegetation", color: [190, 82, 38] },
  { name: "Little change", color: [112, 116, 104] },
  { name: "Gained vegetation", color: [112, 180, 62] },
];
export const HEIGHT = [[58, 82, 72], [101, 122, 80], [154, 146, 96], [158, 118, 82], [190, 178, 164]];
const NODATA = [22, 28, 32];
const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function prepare(raw) {
  const n = raw.size;
  const areas = raw.areas.map((a) => {
    const dem = bytes(a.dem), water = bytes(a.water);
    const years = {};
    for (const [y, v] of Object.entries(a.years)) {
      const q = bytes(v.ndvi);
      years[y] = { ...v, grid: Float32Array.from(q, (b) => (b ? -0.2 + ((b - 1) / 254) * 1.2 : NaN)) };
    }
    const [w, s, e, north] = a.bbox;
    const widthKm = (e - w) * 111.32 * Math.cos((((s + north) / 2) * Math.PI) / 180), heightKm = (north - s) * 110.57;
    return { ...a, water, n, years, widthKm, heightKm, metres: Float32Array.from(dem, (b) => a.elevation[0] + (Math.max(0, b - 1) / 254) * (a.elevation[1] - a.elevation[0])) };
  });
  return { generated: raw.generated, size: n, areas, years: Object.keys(areas[0].years) };
}
export const classOf = (v) => CLASSES.findIndex((c) => v < c.max);
export const classAt = (area, year, i) => (area.water[i] ? 0 : classOf(area.years[year].grid[i]));
export function position(area, index) {
  const [w, s, e, north] = area.bbox, x = index % area.n, y = Math.floor(index / area.n);
  return { lon: w + ((x + 0.5) / area.n) * (e - w), lat: north - ((y + 0.5) / area.n) * (north - s) };
}
export const place = (p) => `${Math.abs(p.lat).toFixed(3)}° ${p.lat >= 0 ? "N" : "S"}, ${Math.abs(p.lon).toFixed(3)}° ${p.lon >= 0 ? "E" : "W"}`;

// layer: {kind:"ndvi", year} | {kind:"change", from, to, threshold} | {kind:"height"}
export function colorAt(area, layer, i) {
  if (layer.kind === "height") {
    const t = (area.metres[i] - area.elevation[0]) / Math.max(1, area.elevation[1] - area.elevation[0]);
    return HEIGHT[Math.min(4, Math.floor(t * 5))];
  }
  if (layer.kind === "change") {
    const d = area.years[layer.to].grid[i] - area.years[layer.from].grid[i];
    if (area.water[i]) return CLASSES[0].color;
    return Number.isNaN(d) ? NODATA : CHANGE[d < -layer.threshold ? 0 : d > layer.threshold ? 2 : 1].color;
  }
  const v = area.years[layer.year].grid[i];
  return Number.isNaN(v) ? NODATA : CLASSES[classAt(area, layer.year, i)].color;
}
export function paint(canvas, area, layer) {
  canvas.width = canvas.height = area.n;
  const g = canvas.getContext("2d"), img = g.createImageData(area.n, area.n);
  for (let i = 0; i < area.n * area.n; i++) img.data.set([...colorAt(area, layer, i), 255], i * 4);
  g.putImageData(img, 0, 0);
  return canvas;
}
export function changeStats(area, from, to, threshold) {
  const a = area.years[from].grid, b = area.years[to].grid;
  let lost = 0, gained = 0, total = 0, sum = 0;
  const hist = new Array(16).fill(0);
  for (let i = 0; i < a.length; i++) {
    const d = b[i] - a[i];
    if (Number.isNaN(d) || area.water[i]) continue;
    total++;
    sum += d;
    if (d < -threshold) lost++;
    if (d > threshold) gained++;
    hist[Math.max(0, Math.min(15, Math.floor((d + 0.4) / 0.05)))]++;
  }
  const km2 = (area.widthKm * area.heightKm) / (area.n * area.n); // water is left out
  return { lost: lost / total, gained: gained / total, stable: 1 - (lost + gained) / total, lostKm2: lost * km2, gainedKm2: gained * km2, mean: sum / total, hist: hist.map((c, i) => ({ from: -0.4 + i * 0.05, share: c / total })) };
}
export function classShares(area, year) {
  const count = CLASSES.map(() => 0);
  let total = 0;
  area.years[year].grid.forEach((v, i) => !Number.isNaN(v) && (count[classAt(area, year, i)]++, total++));
  return count.map((c) => c / total);
}
