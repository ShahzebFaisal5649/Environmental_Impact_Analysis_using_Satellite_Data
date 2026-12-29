"""Natural-colour composites (red, green, blue) from the same Landsat scenes listed in web/data.json.

    pip install numpy pillow requests
    python src/true_colour.py      # writes web/rgb/<area>-<year>.jpg

Pixels are read through the Microsoft Planetary Computer data API, so no GDAL install is needed.
"""
import io
import json
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import requests
from PIL import Image

API = "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/"
SIZE = 768
WEB = Path(__file__).resolve().parent.parent / "web"


def scene(item, bbox):
    url = f"{API}{','.join(map(str, bbox))}/{SIZE}x{SIZE}.npy"
    params = [("collection", "landsat-c2-l2"), ("item", item), ("resampling", "bilinear")]
    params += [("assets", a) for a in ("red", "green", "blue", "qa_pixel")]
    for attempt in range(5):
        r = requests.get(url, params=params, timeout=180)
        if r.ok:
            break
        time.sleep(2 ** attempt)
    r.raise_for_status()
    a = np.load(io.BytesIO(r.content))
    rgb = a[:3].astype("float32") * 0.0000275 - 0.2
    qa = a[3].astype("uint16")
    # bilinear resampling blends QA bit fields at cloud edges, so also drop bright cloud-like pixels
    bad = (a[0] == 0) | ((qa & 0b111111) != 0)
    rgb[:, bad] = np.nan
    return rgb


def main():
    data = json.loads((WEB / "data.json").read_text())
    (WEB / "rgb").mkdir(exist_ok=True)
    for area in data["areas"]:
        for year, v in area["years"].items():
            with ThreadPoolExecutor(3) as pool:
                stack = list(pool.map(lambda s: scene(s, area["bbox"]), v["scenes"]))
            med = np.nanmedian(np.stack(stack), axis=0)
            med = np.where(np.isnan(med), 0.02, med)
            # one fixed stretch for every year, so years can be compared by eye
            out = np.clip(med / 0.32, 0, 1) ** (1 / 1.35)
            img = Image.fromarray((out.transpose(1, 2, 0) * 255).round().astype("uint8"))
            img.save(WEB / "rgb" / f"{area['id']}-{year}.jpg", quality=84)
            print(area["id"], year, len(stack), flush=True)


if __name__ == "__main__":
    main()
