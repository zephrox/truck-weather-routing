"""The heatmap: risk on a fine grid along the routes, for every hour of the slider.

Forecasts are only known at a few hundred points. Wind, rain and snow are interpolated
between those points first, and the risk rules are applied to the result. Interpolating
the levels themselves would invent levels the rules never gave.
"""

from dataclasses import dataclass

import numpy as np

from .forecast import HOUR, Forecast, read_forecasts
from .geo import MILES_PER_DEGREE, RouteLine
from .risk import UNKNOWN, combined_level

HALF_WIDTH_MI = 25
CELL_MI = 7
HOURS = 48
MAX_EDGE_POINTS = 90
EDGE_SPACING_MI = 50
NEIGHBOURS = 6
# Beyond this distance a forecast says too little about a cell to colour it.
MAX_REACH_MI = 90


@dataclass(frozen=True)
class CorridorGrid:
    """Cells on a grid that is even in the map's own projection, so they draw as an image."""

    west: float
    north: float
    east: float
    south: float
    columns: int
    rows: int
    cells: np.ndarray  # index of each cell inside the corridor, row by row
    lat: np.ndarray
    lon: np.ndarray


def _to_y(lat):
    return np.degrees(np.log(np.tan(np.pi / 4 + np.radians(lat) / 2)))


def _to_lat(y):
    return np.degrees(2 * np.arctan(np.exp(np.radians(y))) - np.pi / 2)


def edge_points(routes: list[RouteLine]) -> list[tuple[float, float]]:
    """Forecast points along both edges of the corridor, never more than the budget."""
    total = sum(route.length_mi for route in routes)
    spacing = max(EDGE_SPACING_MI, total * 2 / MAX_EDGE_POINTS)
    points = []
    for route in routes:
        count = max(1, int(route.length_mi // spacing))
        miles = (np.arange(count) + 0.5) * route.length_mi / count
        lat, lon = route.position_at(miles)
        # Direction of travel over 20 miles, so small bends do not swing the edge around.
        lat0, lon0 = route.position_at(np.maximum(miles - 10, 0))
        lat1, lon1 = route.position_at(np.minimum(miles + 10, route.length_mi))
        stretch = np.cos(np.radians(lat))
        east, north = (lon1 - lon0) * stretch, lat1 - lat0
        length = np.maximum(np.hypot(east, north), 1e-9)
        offset = HALF_WIDTH_MI / MILES_PER_DEGREE
        for side in (1, -1):
            points += zip(
                (lat + side * offset * east / length).tolist(),
                (lon - side * offset * north / length / stretch).tolist(),
                strict=True,
            )
    return points[:MAX_EDGE_POINTS]


def build_grid(routes: list[RouteLine]) -> CorridorGrid:
    """Every cell within 25 miles of a route."""
    samples = [route.sample(3) for route in routes]
    lat = np.concatenate([s[0] for s in samples])
    lon = np.concatenate([s[1] for s in samples])
    stretch = np.cos(np.radians(lat.mean()))
    size = CELL_MI / MILES_PER_DEGREE / stretch  # degrees of longitude; same in projected y
    margin = HALF_WIDTH_MI / MILES_PER_DEGREE / stretch + size

    x, y = lon, _to_y(lat)
    west, north = x.min() - margin, y.max() + margin
    columns = int(np.ceil((x.max() + margin - west) / size))
    rows = int(np.ceil((north - (y.min() - margin)) / size))

    on_route = np.zeros((rows, columns), dtype=bool)
    on_route[((north - y) / size).astype(int), ((x - west) / size).astype(int)] = True
    inside = np.zeros_like(on_route)
    reach = int(np.ceil(HALF_WIDTH_MI / CELL_MI))
    hit_rows, hit_columns = np.nonzero(on_route)
    for dr in range(-reach, reach + 1):
        for dc in range(-reach, reach + 1):
            if np.hypot(dr, dc) * CELL_MI <= HALF_WIDTH_MI:
                inside[
                    np.clip(hit_rows + dr, 0, rows - 1), np.clip(hit_columns + dc, 0, columns - 1)
                ] = True

    cells = np.flatnonzero(inside)
    return CorridorGrid(
        west=float(west),
        north=float(_to_lat(north)),
        east=float(west + columns * size),
        south=float(_to_lat(north - rows * size)),
        columns=columns,
        rows=rows,
        cells=cells,
        lat=_to_lat(north - (cells // columns + 0.5) * size),
        lon=west + (cells % columns + 0.5) * size,
    )


def hourly_levels(
    grid: CorridorGrid,
    points: list[tuple[float, float]],
    forecasts: list[Forecast],
    departure: float,
    load_lb: float,
) -> np.ndarray:
    """Risk level per hour and cell, from departure to 48 hours later."""
    times = departure + np.arange(HOURS + 1) * HOUR
    weather = read_forecasts(forecasts, times)
    del weather["gust_mph"]  # shown at checkpoints, but no rule uses it

    neighbours, weights, nearest = _nearest(grid, points)
    blended = {name: _blend(weather[name], neighbours, weights) for name in weather}

    levels = combined_level(
        blended["wind_mph"], blended["rain_in_hr"], blended["snow_in_hr"], load_lb
    )
    levels[nearest > MAX_REACH_MI] = UNKNOWN
    return levels.T


def _blend(values, neighbours, weights) -> np.ndarray:
    """The weighted average of each cell's neighbours, for every hour, skipping gaps."""
    known = ~np.isnan(values)
    complete = known.all()
    values = np.where(known, values, 0).astype(np.float32)
    known = known.astype(np.float32)
    total = weight = 0
    for column, share in zip(neighbours.T, weights.T, strict=True):
        share = share[:, None]
        total = total + share * values[column]
        weight = weight + (share if complete else share * known[column])
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.where(weight > 0, total / weight, np.nan)


def _nearest(grid: CorridorGrid, points: list[tuple[float, float]]):
    """The closest forecast points to each cell, weighted by inverse squared distance."""
    point_lat, point_lon = np.array(points, dtype=np.float32).T
    stretch = np.cos(np.radians(grid.lat.mean()))
    dy = (grid.lat[:, None].astype(np.float32) - point_lat) * MILES_PER_DEGREE
    dx = (grid.lon[:, None].astype(np.float32) - point_lon) * MILES_PER_DEGREE * stretch
    squared = dx * dx + dy * dy
    count = min(NEIGHBOURS, len(points))
    index = np.argpartition(squared, count - 1, axis=1)[:, :count]
    near = np.take_along_axis(squared, index, axis=1)
    return index, 1 / (near + 25), np.sqrt(near.min(axis=1))
