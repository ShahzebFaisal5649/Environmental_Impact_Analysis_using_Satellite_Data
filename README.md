# Environmental impact analysis from satellite data

Vegetation change measured from Landsat 8 and 9, shown over real terrain for three areas: the San Francisco Bay Area, south-west Kansas and Lahore, for 2019, 2021 and 2025.

## Web app

```
python -m http.server -d web 8000
```

A landing page and a workspace with a 3D terrain explorer, swipe comparison, change detection with an adjustable threshold, watched points with CSV export, and a method page. Static files only, no build step and no keys.

## Data pipeline

```
pip install -r requirements.txt
python src/ndvi_analysis.py     # rebuilds web/data.json, about 10 minutes
```

Scenes come from the Microsoft Planetary Computer (USGS Landsat Collection 2 Level-2 and Copernicus DEM GLO-30) with anonymous access. Digital numbers are scaled to reflectance, clouds and shadows are removed with the QA band, and each season is reduced to a median composite.

Limits: a cell covers several hundred metres, three seasons do not make a trend, and Lahore is measured in February to April while the other areas use June to August.

## Notebook

`Environmental_Impact_Analysis_using_Satellite_Data.ipynb` is the Google Earth Engine version. It needs your own Earth Engine account: set `EE_PROJECT`, and `NGROK_AUTHTOKEN` for the Flask tunnel cell. It has not been re-run since the corrections, so its outputs are cleared.

Corrected: retired Collection 1 dataset, unscaled EVI, sampling without a scale, a map centred on the wrong area, time-lapse layers that were never added, and a tunnel token that was written into a cell.

## Author

[Shahzeb Faisal](https://github.com/ShahzebFaisal5649)
