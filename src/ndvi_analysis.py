"""NDVI / EVI composites from Landsat 8-9 Collection 2 Level-2, no account needed.

Data: Microsoft Planetary Computer STAC API (USGS Landsat C2 L2, Copernicus DEM GLO-30).
Writes web/data.json.

    pip install -r requirements.txt
    python src/ndvi_analysis.py
"""
import base64
import json
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

import numpy as np
import rasterio
import requests
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.vrt import WarpedVRT

STAC = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
SIGN = "https://planetarycomputer.microsoft.com/api/sas/v1/token/"
SIZE = 192
MAX_SCENES = 6
AREAS = [
    # id, name, bbox (west, south, east, north), month window
    ("bay", "San Francisco Bay Area", (-122.6, 37.0, -121.6, 38.0), ("06-01", "08-31")),
    ("kansas", "South-west Kansas / Oklahoma panhandle", (-101.6, 36.5, -100.6, 37.0), ("06-01", "08-31")),
    ("lahore", "Lahore", (74.05, 31.3, 74.65, 31.75), ("02-01", "04-15")),
]
YEARS = [2019, 2021, 2025]
ENV = dict(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MAX_RETRY="5", GDAL_HTTP_RETRY_DELAY="2")
_tokens = {}


def sign(href):
    """Append a short-lived, anonymous read token to a blob URL."""
    account = href.split("//")[1].split(".")[0]
    container = href.split("/")[3]
    key = f"{account}/{container}"
    if key not in _tokens:
        for attempt in range(5):
            r = requests.get(SIGN + key, timeout=30)
            if r.ok:
                break
            time.sleep(2 ** attempt)
        r.raise_for_status()
        _tokens[key] = r.json()["token"]
    return f"{href}?{_tokens[key]}"


def search(collection, bbox, extra):
    body = {"collections": [collection], "bbox": bbox, "limit": 100, **extra}
    r = requests.post(STAC, json=body, timeout=60)
    r.raise_for_status()
    return r.json()["features"]


def warp(href, bbox, resampling, nodata):
    url = sign(href)
    with rasterio.Env(**ENV):
        # read from the overview closest to the output grid instead of the full-resolution image
        with rasterio.open(url) as full:
            pixel = abs(full.transform.a) * (111_000 if full.crs.is_geographic else 1)
            target = (bbox[2] - bbox[0]) * 111_000 / SIZE
            usable = [i for i, factor in enumerate(full.overviews(1)) if pixel * factor <= target]
        options = {"overview_level": usable[-1]} if usable else {}
        with rasterio.open(url, **options) as src, WarpedVRT(src, crs="EPSG:4326", transform=from_bounds(*bbox, SIZE, SIZE), width=SIZE,
                       height=SIZE, resampling=resampling, src_nodata=src.nodata, nodata=nodata) as vrt:
            return vrt.read(1)


def scene_bands(item, bbox):
    a = item["assets"]
    qa = warp(a["qa_pixel"]["href"], bbox, Resampling.nearest, 1)
    # bits: 0 fill, 1 dilated cloud, 2 cirrus, 3 cloud, 4 cloud shadow, 5 snow
    bad = (qa & 0b111111) != 0
    # bit 7 flags open water; NDVI alone cannot tell dark sea from bare ground
    out = {"water": np.where(qa == 1, np.nan, (qa >> 7) & 1).astype("float32")}
    for name in ("blue", "red", "nir08"):
        dn = warp(a[name]["href"], bbox, Resampling.bilinear, 0).astype("float32")
        refl = dn * 0.0000275 - 0.2          # Collection 2 surface-reflectance scaling
        refl[bad | (dn == 0)] = np.nan
        out[name] = refl
    return out


def composite(bbox, year, window):
    items = search("landsat-c2-l2", bbox, {
        "datetime": f"{year}-{window[0]}T00:00:00Z/{year}-{window[1]}T23:59:59Z",
        "query": {"eo:cloud_cover": {"lt": 30}, "platform": {"in": ["landsat-8", "landsat-9"]}},
        "sortby": [{"field": "eo:cloud_cover", "direction": "asc"}],
    })
    # keep the clearest few scenes of every path/row so the whole box stays covered
    per_tile = {}
    for it in items:
        tile = (it["properties"].get("landsat:wrs_path"), it["properties"].get("landsat:wrs_row"))
        per_tile.setdefault(tile, []).append(it)
    chosen = [it for group in per_tile.values() for it in group[:max(2, MAX_SCENES // max(1, len(per_tile)))]]
    with ThreadPoolExecutor(6) as pool:
        stacks = list(pool.map(lambda it: scene_bands(it, bbox), chosen))
    med = {k: np.nanmedian(np.stack([s[k] for s in stacks]), axis=0) for k in ("blue", "red", "nir08")}
    med["water"] = np.nanmean(np.stack([s["water"] for s in stacks]), axis=0) > 0.5
    return med, sorted(it["id"] for it in chosen)


def indices(b):
    blue, red, nir = b["blue"], b["red"], b["nir08"]
    with np.errstate(all="ignore"):
        ndvi = (nir - red) / (nir + red)
        evi = 2.5 * (nir - red) / (nir + 6 * red - 7.5 * blue + 1)
    ndvi[(ndvi < -1) | (ndvi > 1)] = np.nan
    evi[(evi < -1) | (evi > 1.5)] = np.nan
    return ndvi, evi


def pack(grid, lo, hi):
    """0 = no data, 1..255 = lo..hi."""
    q = np.where(np.isnan(grid), 0, np.clip((grid - lo) / (hi - lo), 0, 1) * 254 + 1)
    return base64.b64encode(np.round(q).astype("uint8").tobytes()).decode()


def water_mask(years, dem):
    """Open water, one byte per cell: flagged by the QA band in most seasons, or at exactly sea level in the DEM."""
    mask = (np.mean(years, axis=0) > 0.5) | (np.abs(dem) < 0.05)
    return base64.b64encode(mask.astype("uint8").tobytes()).decode()


def elevation(bbox):
    tiles = search("cop-dem-glo-30", bbox, {})
    out = np.full((SIZE, SIZE), np.nan, "float32")
    for it in tiles:
        part = warp(it["assets"]["data"]["href"], bbox, Resampling.average, -9999).astype("float32")
        out = np.where(np.isnan(out) & (part != -9999), part, out)
    return out


def main():
    areas = []
    for key, name, bbox, window in AREAS:
        dem = elevation(bbox)
        lo, hi = float(np.nanmin(dem)), float(np.nanmax(dem))
        area = {"id": key, "name": name, "bbox": bbox, "window": window, "elevation": [round(lo), round(hi)],
                "dem": pack(dem, lo, hi), "years": {}}
        water = []
        for year in YEARS:
            bands, scenes = composite(bbox, year, window)
            ndvi, evi = indices(bands)
            water.append(bands["water"])
            valid = ndvi[~np.isnan(ndvi)]
            area["years"][year] = {
                "ndvi": pack(ndvi, -0.2, 1.0), "scenes": scenes,
                "ndvi_mean": round(float(valid.mean()), 4), "evi_mean": round(float(np.nanmean(evi)), 4),
                "vegetated": round(float((valid > 0.4).mean()), 4),
                "coverage": round(float(len(valid) / ndvi.size), 4),
            }
            print(key, year, len(scenes), {k: v for k, v in area["years"][year].items() if k not in ("ndvi", "scenes")})
        area["water"] = water_mask(water, dem)
        areas.append(area)
    web = Path(__file__).resolve().parent.parent / "web"
    web.mkdir(exist_ok=True)
    (web / "data.json").write_text(json.dumps(
        {"generated": date.today().isoformat(), "size": SIZE, "areas": areas}, separators=(",", ":")))


if __name__ == "__main__":
    main()
