# The United States of Rising Hazards

This is an interactive edition of my previous static map, titled United States of Blooming Risks. Using FEMA's National Risk Index (NRI) dataset, this map aggregates county-level scores of 18 natural hazards into 1K-SQ-MI hexagon units and builds an innovative multivariate visualization with spatial query functionality.

## Data

The map reads three GeoJSON files (WGS 84) from the `data` folder:

| File | Content |
|---|---|
| `points.geojson` | Center of each hexagon with its scores; draws the symbols |
| `hexagons.geojson` | Hexagon outlines with the same scores; used for clicks, search and pop-ups |
| `states.geojson` | State borders |

`score1` to `score18` are the hazard scores (0-100), in alphabetical order of the hazard names: Avalanche, Coastal Flooding, Cold Wave, Drought, Earthquake, Hail, Heat Wave, Hurricane, Ice Storm, Landslide, Lightning, Riverine Flooding, Strong Wind, Tornado, Tsunami, Volcanic Activity, Wildfire, Winter Weather. `score0` is their average. When you update a score, change it in both `points.geojson` and `hexagons.geojson` (match them by `HexID`).

Source: FEMA National Risk Index. The basemap and address search are Esri services.
