// Builds a study area anywhere on Earth from real Landsat 8/9 scenes, in the browser.
// Same steps as src/ndvi_analysis.py, reading pixels through the Planetary Computer data API.
const STAC = "https://planetarycomputer.microsoft.com/api/stac/v1/search";
const BBOX = "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/";
export const SIZE = 192;
export const LIMITS = { minDeg: 0.05, maxDeg: 1.5, firstYear: 2013, maxYears: 6 };
const MAX_SCENES = 6;

export function checkRequest({ bbox, years, months }) {
  const [w, s, e, n] = bbox;
  if (![w, s, e, n].every(Number.isFinite)) return "Fill in all four edges of the box.";
  if (w < -180 || e > 180 || s < -80 || n > 80) return "Longitude must be within ±180 and latitude within ±80.";
  if (e <= w || n <= s) return "East must be greater than west, and north greater than south.";
  if (e - w < LIMITS.minDeg || n - s < LIMITS.minDeg) return `The box must be at least ${LIMITS.minDeg}° on each side.`;
  if (e - w > LIMITS.maxDeg || n - s > LIMITS.maxDeg) return `The box can be at most ${LIMITS.maxDeg}° on each side.`;
  if (!years.length) return "Pick at least two years.";
  if (years.length < 2) return "Pick at least two years so there is something to compare.";
  if (years.length > LIMITS.maxYears) return `Pick at most ${LIMITS.maxYears} years.`;
  if (!(months[0] >= 1 && months[1] <= 12 && months[0] <= months[1])) return "The season must start before it ends, within one year.";
  return null;
}

async function request(url, init, signal) {
  for (let attempt = 0; ; attempt++) {
    let r;
    try {
      r = await fetch(url, { ...init, signal });
    } catch (e) {
      if (signal?.aborted || attempt >= 2) throw signal?.aborted ? e : new Error("The imagery service could not be reached. Check your connection and try again.");
    }
    if (r?.ok) return r;
    if (r && attempt >= 2) throw new Error(`The imagery service answered ${r.status}. Try again in a minute.`);
    await new Promise((done) => setTimeout(done, 800 * 2 ** attempt));
  }
}

const search = async (body, signal) =>
  (await (await request(STAC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, signal)).json()).features;

// NumPy .npy -> { bands, data } for C-ordered uint16 or float32 arrays of shape (bands, h, w)
export function readNpy(buffer) {
  const view = new DataView(buffer);
  const major = view.getUint8(6);
  const length = major === 1 ? view.getUint16(8, true) : view.getUint32(8, true), start = (major === 1 ? 10 : 12) + length;
  const header = new TextDecoder().decode(new Uint8Array(buffer, start - length, length));
  const type = header.match(/'descr':\s*'([^']+)'/)?.[1];
  const shape = header.match(/'shape':\s*\(([^)]*)\)/)?.[1].split(",").filter((s) => s.trim()).map(Number);
  const Kind = { "<u2": Uint16Array, "<i2": Int16Array, "<f4": Float32Array, "|u1": Uint8Array }[type];
  if (!Kind || shape?.length !== 3 || /'fortran_order':\s*True/.test(header)) throw new Error("The imagery service sent an unexpected format.");
  return { bands: shape[0], data: new Kind(buffer.slice(start)) };
}

async function pixels(bbox, collection, item, assets, resampling, signal) {
  const q = new URLSearchParams({ collection, item, resampling });
  assets.forEach((a) => q.append("assets", a));
  const r = await request(`${BBOX}${bbox.join(",")}/${SIZE}x${SIZE}.npy?${q}`, {}, signal);
  return readNpy(await r.arrayBuffer());
}

async function pool(items, size, work) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i]);
    }
  }));
  return out;
}

export function median(values) {
  if (!values.length) return NaN;
  values.sort((a, b) => a - b);
  return (values[(values.length - 1) >> 1] + values[values.length >> 1]) / 2;
}

const seasonText = (months) => months.map((m, i) => `${String(m).padStart(2, "0")}-${i ? new Date(2001, m, 0).getDate() : "01"}`);

export async function pickScenes(bbox, year, window, signal) {
  const items = await search({
    collections: ["landsat-c2-l2"], bbox, limit: 100,
    datetime: `${year}-${window[0]}T00:00:00Z/${year}-${window[1]}T23:59:59Z`,
    query: { "eo:cloud_cover": { lt: 30 }, platform: { in: ["landsat-8", "landsat-9"] } },
    sortby: [{ field: "eo:cloud_cover", direction: "asc" }],
  }, signal);
  const tiles = new Map();
  for (const it of items) {
    const key = it.properties["landsat:wrs_path"] + "/" + it.properties["landsat:wrs_row"];
    (tiles.get(key) || tiles.set(key, []).get(key)).push(it.id);
  }
  return [...tiles.values()].flatMap((g) => g.slice(0, Math.max(2, Math.floor(MAX_SCENES / tiles.size)))).sort();
}

export function composite(stacks) {
  const cells = SIZE * SIZE;
  const ndvi = new Float32Array(cells), evi = new Float32Array(cells), water = new Float32Array(cells), rgb = new Uint8ClampedArray(cells * 3);
  for (let i = 0; i < cells; i++) {
    const red = [], green = [], blue = [], nir = [];
    let seen = 0, wet = 0;
    for (const { data, bands } of stacks) {
      // bands: red, green, blue, nir08, qa_pixel, mask
      if (!data[(bands - 1) * cells + i]) continue;
      const qa = data[4 * cells + i];
      if (qa !== 1) seen++, (wet += (qa >> 7) & 1);
      if (qa & 0b111111 || !data[i]) continue;
      [red, green, blue, nir].forEach((list, b) => list.push(data[b * cells + i] * 0.0000275 - 0.2));
    }
    const r = median(red), g = median(green), b = median(blue), n = median(nir);
    let v = (n - r) / (n + r), e = (2.5 * (n - r)) / (n + 6 * r - 7.5 * b + 1);
    ndvi[i] = v >= -1 && v <= 1 ? v : NaN;
    evi[i] = e >= -1 && e <= 1.5 ? e : NaN;
    water[i] = seen ? wet / seen : 0;
    [r, g, b].forEach((x, k) => (rgb[i * 3 + k] = Number.isNaN(x) ? 24 : Math.pow(Math.max(0, Math.min(1, x / 0.32)), 1 / 1.35) * 255));
  }
  return { ndvi, evi, water, rgb };
}

export function summarise(ndvi, evi, scenes) {
  let n = 0, sum = 0, veg = 0, esum = 0, en = 0;
  for (const v of ndvi) if (!Number.isNaN(v)) n++, (sum += v), v > 0.4 && veg++;
  for (const v of evi) if (!Number.isNaN(v)) en++, (esum += v);
  return { scenes, ndvi_mean: n ? sum / n : NaN, evi_mean: en ? esum / en : NaN, vegetated: n ? veg / n : NaN, coverage: n / ndvi.length };
}

export async function fetchArea({ name, bbox, years, months }, onProgress = () => {}, signal) {
  const window = seasonText(months);
  onProgress("Looking for clear scenes", 0.02);
  const [demItems, ...scenes] = await Promise.all([
    search({ collections: ["cop-dem-glo-30"], bbox, limit: 16 }, signal),
    ...years.map((y) => pickScenes(bbox, y, window, signal)),
  ]);
  const empty = years.filter((_, i) => !scenes[i].length);
  if (empty.length) throw new Error(`No Landsat 8 or 9 scene under 30% cloud for ${empty.join(", ")} in that season. Try other months or years.`);
  const total = demItems.length + scenes.reduce((s, l) => s + l.length, 0);
  let done = 0;
  const step = (text) => onProgress(text, 0.05 + (0.95 * ++done) / total);

  const metres = new Float32Array(SIZE * SIZE).fill(NaN);
  for (const tile of demItems) {
    const { data, bands } = await pixels(bbox, "cop-dem-glo-30", tile.id, ["data"], "bilinear", signal);
    for (let i = 0; i < metres.length; i++) if (Number.isNaN(metres[i]) && data[(bands - 1) * metres.length + i]) metres[i] = data[i];
    step("Reading elevation");
  }
  let lo = Infinity, hi = -Infinity;
  for (const v of metres) if (!Number.isNaN(v)) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
  if (lo > hi) (lo = 0), (hi = 0); // open sea has no elevation tiles
  for (let i = 0; i < metres.length; i++) if (Number.isNaN(metres[i])) metres[i] = 0;

  const out = {}, wet = [];
  for (const [k, year] of years.entries()) {
    const stacks = await pool(scenes[k], 3, async (id) => {
      const stack = await pixels(bbox, "landsat-c2-l2", id, ["red", "green", "blue", "nir08", "qa_pixel"], "nearest", signal);
      step(`Reading ${year} scenes`);
      return stack;
    });
    const c = composite(stacks);
    wet.push(c.water);
    out[year] = { ...summarise(c.ndvi, c.evi, scenes[k]), grid: c.ndvi, rgb: c.rgb };
    if (!(out[year].coverage > 0.05)) throw new Error(`Almost nothing in the box was clear in ${year}. Try other months.`);
  }
  const water = new Uint8Array(SIZE * SIZE);
  for (let i = 0; i < water.length; i++) water[i] = wet.reduce((s, w) => s + w[i], 0) / wet.length > 0.5 || Math.abs(metres[i]) < 0.05 ? 1 : 0;
  const [w, s, e, north] = bbox;
  return {
    id: "my-" + Date.now().toString(36), name, custom: true, built: new Date().toISOString().slice(0, 10), bbox, window, n: SIZE,
    elevation: [Math.round(lo), Math.round(hi)], metres, water, years: out,
    widthKm: (e - w) * 111.32 * Math.cos((((s + north) / 2) * Math.PI) / 180), heightKm: (north - s) * 110.57,
  };
}
