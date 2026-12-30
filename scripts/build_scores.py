"""Build the score files in data/ from the FEMA National Risk Index (NRI).

Usage (needs Python with geopandas and shapely 2.1; takes a few minutes):
    python scripts/build_scores.py NRI_GDB_Counties.gdb NRI_GDB_CensusTracts.gdb

Hexagons: every score is the average of the official FEMA risk scores (*_RISKS) of the counties or census tracts
inside the hexagon, weighted by the area each one covers. Places without a rating are left out of the average.
The 1,000-sq-mi and 250-sq-mi hexagons use counties; the 62.5-sq-mi hexagons use census tracts. FEMA ranks
counties against counties and tracts against tracts, so scores of the two kinds cannot be compared.

Original units: the counties and census tracts themselves with their FEMA scores and simplified borders.

The 1,000-sq-mi grid is read from data/hexagons.geojson, so its geometry and IDs never change.
"""
import json
import shutil
import sys
import warnings
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
from pyproj import Transformer

warnings.filterwarnings("ignore")
DATA = Path(__file__).resolve().parent.parent / "data"
SQ_MI = 2589988.110336
CRS = {"CONT": "EPSG:5070", "AK": "EPSG:3338", "HI": "ESRI:102007"}  # Albers equal area for each region
COUNTY_STEP, TRACT_STEP = 2, 4  # How many times narrower than level 1 the hexagons of the finer levels are
TERRITORIES = ["PR", "GU", "VI", "AS", "MP"]
# score1 to score18, in alphabetical order of the names used by earlier NRI versions
HAZARDS = ["AVLN", "CFLD", "CWAV", "DRGT", "ERQK", "HAIL", "HWAV", "HRCN", "ISTM",
           "LNDS", "LTNG", "IFLD", "SWND", "TRND", "TSUN", "VLCN", "WFIR", "WNTW"]
SCORES = [f"score{i}" for i in range(1, 19)]
SPACING = np.sqrt(2 * 1000 * SQ_MI / np.sqrt(3))  # Distance between the centers of 1,000-sq-mi hexagons
COUNTY_TOLERANCE, TRACT_TOLERANCE = 500, 30  # Border simplification in meters
MIN_LAND = 0.01  # Small hexagons with less land than this share are left out
FIELDS = [f"{h}_RISKS" for h in HAZARDS]
SOURCES = {"county": "NRI_Counties", "tract": "NRI_CensusTracts"}


def get_region(state):
    return state if state in CRS else "CONT"


def overlaps(units, hexagons):
    """Index pairs (unit, hexagon) that overlap, and the area of each overlap."""
    unit_index, hex_index = shapely.STRtree(hexagons).query(units, predicate="intersects")
    areas = shapely.area(units)[unit_index]
    split = np.bincount(unit_index, minlength=len(units))[unit_index] > 1
    split |= ~shapely.covers(hexagons[hex_index], units[unit_index])
    areas[split] = shapely.area(shapely.intersection(units[unit_index[split]], hexagons[hex_index[split]]))
    return unit_index, hex_index, areas


def list_states(path, kind):
    states = gpd.read_file(path, layer=SOURCES[kind], columns=["STATEABBRV"], ignore_geometry=True).STATEABBRV
    return sorted(set(states) - set(TERRITORIES))


def read_units(path, kind, states, region):
    names = ["STATEABBRV", "COUNTY", "COUNTYTYPE", "STCOFIPS", "POPULATION", "NRI_VER"] + (["TRACTFIPS"] if kind == "tract" else [])
    where = "STATEABBRV IN (" + ",".join(f"'{state}'" for state in states) + ")"
    units = gpd.read_file(path, layer=SOURCES[kind], columns=names + FIELDS, where=where).to_crs(CRS[region])
    units.geometry = shapely.make_valid(units.geometry.values)
    return units


def weighted_sums(shapes, values, hexagons):
    """For each overlap: hexagon index, then score x area and rated area for the 18 hazards, and the land area."""
    u, h, area = overlaps(shapes, hexagons)
    weights = area[:, None] * ~np.isnan(values[u])
    return h, np.hstack([np.nan_to_num(values[u]) * weights, weights, area[:, None]])


def average(sums):
    return np.divide(sums[:, :18], sums[:, 18:36], out=np.zeros((len(sums), 18)), where=sums[:, 18:36] > 0)


def make_lattice(grid, region, step):
    """Origin and spacing of the hexagon lattice that is `step` times finer than level 1."""
    centers = grid[grid.region == region].to_crs(CRS[region]).geometry.centroid
    return centers.x.values[0], centers.y.values[0], SPACING / step


def lattice_centers(i, j, lattice):
    x0, y0, d = lattice
    return x0 + i * d + (j % 2) * d / 2, y0 + j * d * np.sqrt(3) / 2


def hexagons_over(units, lattice):
    """All hexagons of a lattice around the given places."""
    x0, y0, d = lattice
    row_height, radius = d * np.sqrt(3) / 2, d / np.sqrt(3)
    angles = np.radians(90 - 60 * np.arange(6))
    left, bottom, right, top = shapely.total_bounds(units)
    j, i = np.meshgrid(np.arange((bottom - y0) // row_height - 2, (top - y0) // row_height + 4),
                       np.arange((left - x0) // d - 2, (right - x0) // d + 4), indexing="ij")
    i, j = i.ravel().astype(int), j.ravel().astype(int)
    x, y = lattice_centers(i, j, lattice)
    return i, j, shapely.polygons(np.stack([x[:, None] + radius * np.cos(angles), y[:, None] + radius * np.sin(angles)], -1))


def finish_level(parts, grid, step):
    """Add up the parts of a finer level and find the hexagon centers."""
    keys = ["region", "i", "j"]
    cells = pd.concat(parts).groupby(keys).sum().reset_index()
    cells = cells[cells[36] >= MIN_LAND * 1000 / step ** 2 * SQ_MI].reset_index(drop=True)
    cells["x"] = cells["y"] = 0.0
    for region in CRS:
        rows = cells.region == region
        cells.loc[rows, "x"], cells.loc[rows, "y"] = lattice_centers(
            cells.i[rows].values, cells.j[rows].values, make_lattice(grid, region, step))
    return cells, average(cells[list(range(37))].values)


def unit_rows(units, kind, tolerance):
    """[ID, county name, lon, lat, rings, scores] and the population of each county or tract."""
    shapes = units.geometry.values
    simple = shapely.coverage_simplify(np.asarray(shapes), tolerance)
    simple = np.where(shapely.is_empty(simple), np.asarray(shapes), simple)
    centers = shapely.centroid(np.asarray(shapes))
    centers = np.where(shapely.contains(np.asarray(shapes), centers), centers, shapely.point_on_surface(np.asarray(shapes)))
    transform = Transformer.from_crs(units.crs, 4326, always_xy=True).transform
    lon, lat = transform(shapely.get_x(centers), shapely.get_y(centers))
    rows = []
    for k, unit in enumerate(units.itertuples(index=False)):
        rings = []
        for part in shapely.get_parts(simple[k]):
            if part.geom_type != "Polygon":
                continue
            part = shapely.geometry.polygon.orient(part, -1)  # Outer rings clockwise, as ArcGIS expects
            for ring in [part.exterior, *part.interiors]:
                x, y = transform(*np.array(ring.coords).T)
                x = lon[k] + (np.asarray(x) - lon[k] + 180) % 360 - 180  # In one piece at the 180 degree meridian
                points = [(round(float(a) * 10000), round(float(b) * 10000)) for a, b in zip(x, y)]
                points = [a for a, b in zip(points, points[1:]) if a != b]  # The last point repeats the first
                if len(points) >= 3:
                    # First corner, then the steps from corner to corner: half the size of plain coordinates
                    steps = [(b[0] - a[0], b[1] - a[1]) for a, b in zip(points, points[1:])]
                    rings.append([v for point in points[:1] + steps for v in point])
        scores = [getattr(unit, f) for f in FIELDS]
        rows.append([unit.TRACTFIPS if kind == "tract" else unit.STCOFIPS,
                     " ".join(filter(None, [unit.COUNTY, unit.COUNTYTYPE])) + ", " + unit.STATEABBRV,
                     round(float(lon[k]), 4), round(float(lat[k]), 4), rings,
                     [None if np.isnan(v) else number(v) for v in scores]])
    return list(zip(rows, units.POPULATION))


def add_spacing(rows, populations):
    """Insert the spacing (km on the Web Mercator map) up to which a symbol can be shown without crowding.

    Start with a wide spacing and take the units from the most to the least populated, skipping those too close to
    one already taken. Then repeat with narrower and narrower spacings. The units with a spacing of at least s are
    never closer to each other than s, and none could be added without crowding.
    """
    x, y = Transformer.from_crs(4326, 3857, always_xy=True).transform([r[2] for r in rows], [r[3] for r in rows])
    x, y = np.array(x, "float32") / 1000, np.array(y, "float32") / 1000
    order = np.argsort(-np.array(populations), kind="stable")
    distance = np.full(len(rows), np.inf, "float32")  # To the closest unit taken so far
    result = np.zeros(len(rows))
    spacing = 5000.0
    while spacing > 0.05:
        for k in order[distance[order] >= spacing]:
            if distance[k] >= spacing:
                result[k] = spacing
                distance = np.minimum(distance, np.hypot(x - x[k], y - y[k]))
        spacing /= 1.1
    for row, value in zip(rows, result):
        row.insert(4, round(float(value), 2))


def number(value, digits=1):
    value = round(float(value), digits)
    return int(value) if value.is_integer() else value


def corners(cells, region, step):
    rows = np.where(cells.region == region)[0]
    transform = Transformer.from_crs(CRS[region], 4326, always_xy=True).transform
    x, y = cells.x.values[rows], cells.y.values[rows]
    angles, radius = np.radians(90 + 60 * np.arange(6)), SPACING / step / np.sqrt(3)
    lon, lat = transform(x, y)
    ring_lon, ring_lat = transform(x[:, None] + radius * np.cos(angles), y[:, None] + radius * np.sin(angles))
    return rows, lon, lat, ring_lon, ring_lat


def write_collection(path, features):
    lines = ",\n".join(json.dumps(f, separators=(",", ":")) for f in features)
    path.write_text('{"type":"FeatureCollection","features":[\n' + lines + "\n]}\n", newline="")


def write_level_1(scores, grid):
    by_id = dict(zip(grid.HexID, scores))
    for name in ["hexagons", "points"]:
        path = DATA / f"{name}.geojson"
        features = json.loads(path.read_text())["features"]
        for feature in features:
            values = by_id[feature["properties"]["HexID"]]
            feature["properties"]["score0"] = number(values.mean(), 2)
            feature["properties"].update({s: number(v, 2) for s, v in zip(SCORES, values)})
        write_collection(path, features)


def write_level_2(cells, scores):
    features = []
    for region in CRS:
        for row, lon, lat, ring_lon, ring_lat in zip(*corners(cells, region, 2)):
            ring = np.column_stack([ring_lon, ring_lat])
            ring = np.vstack([ring, ring[:1]])
            if np.ptp(ring[:, 0]) > 180:  # Crosses the 180 degree meridian: split in two
                ring[:, 0] %= 360
                shape = shapely.Polygon(ring)
                halves = [(shapely.box(0, -90, 180, 90), 0), (shapely.box(180, -90, 360, 90), 360)]
                polygons = []
                for box, shift in halves:
                    half = shapely.geometry.polygon.orient(shape.intersection(box))
                    if not half.is_empty:
                        polygons.append([[[round(x - shift, 5), round(y, 5)] for x, y in half.exterior.coords]])
                geometry = {"type": "MultiPolygon", "coordinates": polygons}
            else:
                geometry = {"type": "Polygon", "coordinates": [[[round(x, 5), round(y, 5)] for x, y in ring]]}
            properties = {"HexID": f"{region}_T{cells.i[row]}_{cells.j[row]}", "lon": round(lon, 5), "lat": round(lat, 5),
                          "score0": number(scores[row].mean())}
            properties.update({s: number(v) for s, v in zip(SCORES, scores[row])})
            features.append({"type": "Feature", "id": len(features) + 1, "geometry": geometry, "properties": properties})
    write_collection(DATA / "hexagons_250.geojson", features)


def write_tiles(folder, rows, degrees):
    """Rows of [ID, lon, lat, ...] or [ID, name, lon, lat, ...], one file for each tile of the given size."""
    folder = DATA / folder
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir()
    tiles = {}
    for row in rows:
        lon, lat = row[2:4] if isinstance(row[1], str) else row[1:3]
        tiles.setdefault(f"{int(lon // degrees)}_{int(lat // degrees)}", []).append(row)
    for name, tile in tiles.items():
        write_rows(folder / f"{name}.json", tile)
    (folder / "index.json").write_text(json.dumps(sorted(tiles), separators=(",", ":")) + "\n", newline="")


def write_rows(path, rows):
    path.write_text("[\n" + ",\n".join(json.dumps(r, separators=(",", ":")) for r in rows) + "\n]\n", newline="")


def write_level_3(cells, scores):
    rows = []
    for region in CRS:
        for row, lon, lat, ring_lon, ring_lat in zip(*corners(cells, region, 4)):
            ring_lon = lon + (ring_lon - lon + 180) % 360 - 180  # Keep hexagons at the 180 degree meridian in one piece
            ring = [round(float(v), 4) for pair in zip(ring_lon, ring_lat) for v in pair]
            rows.append([f"{region}_U{cells.i[row]}_{cells.j[row]}", round(lon, 4), round(lat, 4), ring,
                         [number(v) for v in scores[row]]])
    write_tiles("hexagons_62", rows, 3)


def finer_sums(units, grid, region, step):
    """Weighted sums of the finer hexagons that touch the given places."""
    i, j, hexagons = hexagons_over(units.geometry.values, make_lattice(grid, region, step))
    h, sums = weighted_sums(units.geometry.values, units[FIELDS].values.astype(float), hexagons)
    return pd.DataFrame(sums).assign(region=region, i=i[h], j=j[h]).groupby(["region", "i", "j"]).sum().reset_index()


def process_counties(path, grid):
    """Scores of the 1,000-sq-mi hexagons, sums for the 250-sq-mi hexagons and the rows of all counties."""
    sums = np.zeros((len(grid), 37))
    finer, counties = [], []
    states = list_states(path, "county")
    for region, crs in CRS.items():
        rows = np.where(grid.region == region)[0]
        hexagons = shapely.make_valid(grid.iloc[rows].to_crs(crs).geometry.values)
        units = read_units(path, "county", [s for s in states if get_region(s) == region], region)
        print(region, "counties, NRI version", units.NRI_VER.unique(), flush=True)
        h, parts = weighted_sums(units.geometry.values, units[FIELDS].values.astype(float), hexagons)
        np.add.at(sums, rows[h], parts)
        finer.append(finer_sums(units, grid, region, COUNTY_STEP))
        counties += unit_rows(units, "county", COUNTY_TOLERANCE)
    return average(sums), finer, counties


def process_tracts(path, grid, state):
    """Sums for the 62.5-sq-mi hexagons in one state, and the rows of its census tracts."""
    region = get_region(state)
    units = read_units(path, "tract", [state], region)
    return finer_sums(units, grid, region, TRACT_STEP), unit_rows(units, "tract", TRACT_TOLERANCE)


def write_all(grid, level_1, county_parts, counties, tract_results):
    write_level_1(level_1, grid)
    write_level_2(*finish_level(county_parts, grid, COUNTY_STEP))
    write_level_3(*finish_level([parts for parts, _ in tract_results], grid, TRACT_STEP))
    tracts = [unit for _, units in tract_results for unit in units]
    results = []
    for units in (counties, tracts):
        units = [unit for unit in units if any(v is not None for v in unit[0][-1])]  # Leave out places without any score
        rows, populations = zip(*units)
        add_spacing(rows, populations)
        results.append(rows)
    write_rows(DATA / "counties.json", results[0])
    write_tiles("tracts", results[1], 2)
    print("Counties:", len(results[0]), "Census tracts:", len(results[1]))


def read_grid():
    grid = gpd.read_file(DATA / "hexagons.geojson")
    return grid.assign(region=grid.HexID.str.split("_").str[0])


def main(counties_path, tracts_path):
    grid = read_grid()
    level_1, county_parts, counties = process_counties(counties_path, grid)
    tract_results = [process_tracts(tracts_path, grid, state) for state in list_states(tracts_path, "tract")]
    write_all(grid, level_1, county_parts, counties, tract_results)


if __name__ == "__main__":
    main(*sys.argv[1:3])
