// Study areas: the three built into the site plus those built in this browser (kept in IndexedDB).
import { prepare, loadPhotos } from "./data.js";
import { loadJson, store } from "./kit.js";

const DB = "greenline", STORE = "areas";

function open() {
  return new Promise((ok, fail) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}
async function tx(mode, work) {
  const db = await open();
  try {
    return await new Promise((ok, fail) => {
      const t = db.transaction(STORE, mode), request = work(t.objectStore(STORE));
      t.oncomplete = () => ok(request.result);
      t.onerror = t.onabort = () => fail(t.error);
    });
  } finally {
    db.close();
  }
}

export async function loadAreas() {
  const data = prepare(await loadJson("data.json"));
  let mine = [];
  try {
    mine = await tx("readonly", (s) => s.getAll());
  } catch (e) {
    console.warn("Saved areas are not available in this browser", e);
  }
  await Promise.all(data.areas.map(loadPhotos));
  return { generated: data.generated, size: data.size, areas: [...data.areas, ...mine.sort((a, b) => a.id.localeCompare(b.id))] };
}

export const saveArea = (area) => tx("readwrite", (s) => s.put(area));

export async function deleteArea(id) {
  await tx("readwrite", (s) => s.delete(id));
  for (const key of ["greenline.points", "greenline.zones", "greenline.lines"]) store.set(key, store.get(key, []).filter((x) => x.area !== id));
}

export const clearAreas = () => tx("readwrite", (s) => s.clear()).catch(() => {});
