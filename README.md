# Greenline: environmental impact analysis from satellite data

Vegetation change measured from Landsat 8 and 9, shown over real terrain. Three areas are built in (San Francisco Bay Area, south-west Kansas and Lahore, for 2019, 2021 and 2025), and you can build your own for any square of land from 0.05 to 1.5 degrees a side.

Live: https://greenline-ndvi.vercel.app. Full documentation: [docs/Greenline-Documentation.pdf](docs/Greenline-Documentation.pdf).

![Landing page](docs/img/home.jpg)

## Features

| Page | What it does |
|---|---|
| 3D explorer | Terrain block from the Copernicus elevation model with natural colour, vegetation classes, change, elevation or the layers lifted apart. Click to keep a point. |
| Compare | Swipe between two years, natural colour or vegetation. |
| Change | Loss and gain at your threshold, ranked connected patches (GeoJSON), class transition matrix (CSV). |
| Areas of interest | Draw a boundary or upload GeoJSON or KML. Mean, median, deviation, range and class areas for each year; transitions; CSV and GeoJSON. |
| Transect | Elevation and NDVI along a drawn or uploaded line, with CSV. |
| Field points | Upload sample plots as CSV, GeoJSON or KML and read NDVI for each year. |
| New area | Reads Landsat scenes and elevation in your browser from Microsoft Planetary Computer. No account or key. |
| GIS export | GeoTIFF (WGS 84) of NDVI, NDVI difference, vegetation classes and elevation. |
| Report | Printable summary of a study area or an area of interest, with maps, statistics, scene IDs and limits. |

![Areas of interest](docs/img/zones.jpg)
![Change detection](docs/img/change.jpg)

Files you upload are read in the browser and are not sent anywhere. Saved points, boundaries, lines and your own areas stay in that browser.

## Run locally

```
python -m http.server -d web 8000
```

Static files, no build step. The 3D library (three.js 0.170.0) and fonts load from a CDN.

## Tests

```
npm test
```

Node 18 or later, no dependencies to install. They cover the zone, transition, patch and transect calculations, file parsing, the GeoTIFF writer and the compositing steps.

## Rebuild the built-in data

```
pip install -r requirements.txt
python src/ndvi_analysis.py     # web/data.json, about 10 minutes
python src/true_colour.py       # web/rgb/*.jpg, natural colour from the same scenes
```

Scenes come from the Microsoft Planetary Computer (USGS Landsat Collection 2 Level-2 and Copernicus DEM GLO-30) with anonymous access.

## Deployment

Vercel serves the `web/` folder as static files (`vercel.json`). No environment variables.

## Limits

- Grids are 192 by 192 cells, so a cell is 100 m to several hundred metres wide. Small parks and fields blend together.
- Each year is one season. A few seasons do not make a trend or show a cause.
- Vegetation classes are NDVI ranges, not a surveyed land-cover map.
- Lahore is measured in February to April, the other built-in areas June to August.
- Building your own area depends on the Planetary Computer public service and takes about one to two minutes. Cloudy seasons can have no usable scene. Cloud that the quality band misses can remain.
- Areas of interest are counted by cell centre.

## Notebook

`Environmental_Impact_Analysis_using_Satellite_Data.ipynb` is the Google Earth Engine version. It needs your own Earth Engine account: set `EE_PROJECT`, and `NGROK_AUTHTOKEN` for the Flask tunnel cell. It has not been re-run since its earlier corrections, so its outputs are cleared.

## Author

[Shahzeb Faisal](https://github.com/ShahzebFaisal5649)
