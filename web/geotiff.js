// Writes a single-band Float32 GeoTIFF in WGS84 (EPSG:4326), readable by QGIS, ArcGIS and GDAL.
export const NODATA = -9999;

export function geoTiff(area, values) {
  const n = area.n, [w, s, e, north] = area.bbox;
  const nodata = String(NODATA) + "\0";
  // [tag, type, values]  types: 2 ascii, 3 short, 4 long, 12 double
  const tags = [
    [256, 3, [n]], [257, 3, [n]], [258, 3, [32]], [259, 3, [1]], [262, 3, [1]],
    [273, 4, [0]], [277, 3, [1]], [278, 3, [n]], [279, 4, [n * n * 4]], [339, 3, [3]],
    [33550, 12, [(e - w) / n, (north - s) / n, 0]],
    [33922, 12, [0, 0, 0, w, north, 0]],
    [34735, 3, [1, 1, 0, 3, 1024, 0, 1, 2, 1025, 0, 1, 1, 2048, 0, 1, 4326]],
    [42113, 2, [...nodata].map((c) => c.charCodeAt(0))],
  ];
  const size = { 2: 1, 3: 2, 4: 4, 12: 8 };
  const ifd = 8, extraStart = ifd + 2 + tags.length * 12 + 4;
  let extra = extraStart;
  const offsets = tags.map(([, type, v]) => {
    const bytes = size[type] * v.length;
    if (bytes <= 4) return null;
    const at = extra;
    extra += bytes + (bytes % 2);
    return at;
  });
  const data = extra + (extra % 4 ? 4 - (extra % 4) : 0);
  const out = new ArrayBuffer(data + n * n * 4), view = new DataView(out);
  view.setUint16(0, 0x4949, true);
  view.setUint16(2, 42, true);
  view.setUint32(4, ifd, true);
  view.setUint16(ifd, tags.length, true);
  const put = (at, type, v) =>
    v.forEach((x, i) => {
      if (type === 2) view.setUint8(at + i, x);
      else if (type === 3) view.setUint16(at + i * 2, x, true);
      else if (type === 4) view.setUint32(at + i * 4, x, true);
      else view.setFloat64(at + i * 8, x, true);
    });
  tags.forEach(([tag, type, v], k) => {
    const at = ifd + 2 + k * 12;
    view.setUint16(at, tag, true);
    view.setUint16(at + 2, type, true);
    view.setUint32(at + 4, v.length, true);
    if (tag === 273) view.setUint32(at + 8, data, true);
    else if (offsets[k] === null) put(at + 8, type, v);
    else view.setUint32(at + 8, offsets[k], true), put(offsets[k], type, v);
  });
  for (let i = 0; i < n * n; i++) view.setFloat32(data + i * 4, Number.isNaN(values[i]) ? NODATA : values[i], true);
  return new Uint8Array(out);
}
