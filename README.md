# The United States of Rising Hazards

This is an interactive edition of my previous static map, titled United States of Blooming Risks. It maps the risk scores of 18 natural hazards from FEMA's National Risk Index (NRI, Dec 2025 release) in an innovative multivariate visualization with spatial query functionality. Hexagons of 1,000, 250 and 62.5 square miles replace each other as you zoom in, and the original counties and census tracts can be shown instead.

## Data

The map reads these files (WGS 84) from the `data` folder:

| File | Content |
|---|---|
| `points.geojson`, `hexagons.geojson` | 1,000-sq-mi hexagons with their scores: centers for the symbols, outlines for clicks, search and pop-ups |
| `hexagons_250.geojson` | 250-sq-mi hexagons, shown when zoomed in |
| `hexagons_62/` | 62.5-sq-mi hexagons, for the closest zoom levels, in tiles of 3 by 3 degrees. Each row is `[HexID, lon, lat, [corners], [score1 to score18]]` |
| `counties.json` | Counties, shown when County/Tract is chosen in Map Settings. Each row is `[FIPS code, name, lon, lat, spacing, [rings], [score1 to score18]]`. A ring is its first corner in 1/10,000 degree, then the steps from corner to corner |
| `tracts/` | Census tracts in the same format, for the closest zoom levels, in tiles of 2 by 2 degrees |
| `states.geojson` | State borders |

`score1` to `score18` are the hazard scores (0-100): Avalanche, Coastal Flooding, Cold Wave, Drought, Earthquake, Hail, Heat Wave, Hurricane, Ice Storm, Landslide, Lightning, Inland Flooding, Strong Wind, Tornado, Tsunami, Volcanic Activity, Wildfire, Winter Weather. `score0` is their average.

All scores are the official FEMA risk scores (`*_RISKS`) of the National Risk Index, version 1.20 (Dec 2025):

- **1,000 and 250 sq mi hexagons**: average of the county scores, weighted by the area of each county inside the hexagon.
- **62.5 sq mi hexagons**: the same with census tract scores.
- **Counties and census tracts**: the FEMA scores as they are, with simplified borders. A place without a FEMA rating has the score `null`; hexagons leave such places out of the average.

FEMA ranks counties against counties and census tracts against census tracts, so the two kinds of scores cannot be compared. Many places look different when the map switches from one to the other.

Where counties or tracts are crowded, the map leaves out symbols that would overlap, keeping the most populated places first. `spacing` is the distance (km on the Web Mercator map) up to which a symbol can be shown.

To rebuild the files after a new FEMA release, download the county and census tract geodatabases and run:

```
python scripts/build_scores.py NRI_GDB_Counties.gdb NRI_GDB_CensusTracts.gdb
```

Source: FEMA National Risk Index. The basemap and address search are Esri services.
