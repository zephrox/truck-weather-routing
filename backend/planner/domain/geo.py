"""Distances and positions along a route."""

from dataclasses import dataclass
from functools import cached_property

import numpy as np

EARTH_RADIUS_MI = 3958.8
MILES_PER_DEGREE = 69.0
METERS_PER_MILE = 1609.344


def haversine_miles(lat1, lon1, lat2, lon2):
    lat1, lon1, lat2, lon2 = (
        np.radians(np.asarray(v, dtype=float)) for v in (lat1, lon1, lat2, lon2)
    )
    a = (
        np.sin((lat2 - lat1) / 2) ** 2
        + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2) ** 2
    )
    return 2 * EARTH_RADIUS_MI * np.arcsin(np.sqrt(a))


@dataclass(frozen=True)
class RouteLine:
    """A route with the routing service's own distance and drive time at every point."""

    lat: np.ndarray
    lon: np.ndarray
    miles: np.ndarray
    seconds: np.ndarray

    @property
    def length_mi(self) -> float:
        return float(self.miles[-1])

    @property
    def duration_s(self) -> float:
        return float(self.seconds[-1])

    def position_at(self, mile):
        return np.interp(mile, self.miles, self.lat), np.interp(mile, self.miles, self.lon)

    def seconds_at(self, mile):
        return np.interp(mile, self.miles, self.seconds)

    def sample(self, step_mi: float):
        """Evenly spaced points, always including both ends."""
        count = max(2, int(np.ceil(self.length_mi / step_mi)) + 1)
        return self.position_at(np.linspace(0, self.length_mi, count))

    @cached_property
    def simplified_index(self) -> np.ndarray:
        return simplify(self.lat, self.lon)


def simplify(lat, lon, tolerance_mi: float = 0.06) -> np.ndarray:
    """Douglas-Peucker: indexes of the points needed to draw the line within the tolerance."""
    x = np.asarray(lon) * np.cos(np.radians(np.mean(lat))) * MILES_PER_DEGREE
    y = np.asarray(lat) * MILES_PER_DEGREE
    keep = np.zeros(len(x), dtype=bool)
    keep[[0, -1]] = True
    stack = [(0, len(x) - 1)]
    while stack:
        start, end = stack.pop()
        if end - start < 2:
            continue
        dx, dy = x[end] - x[start], y[end] - y[start]
        px, py = x[start + 1 : end] - x[start], y[start + 1 : end] - y[start]
        length_sq = dx * dx + dy * dy
        along = np.clip((px * dx + py * dy) / length_sq, 0, 1) if length_sq else 0.0
        distance = np.hypot(px - along * dx, py - along * dy)
        furthest = int(distance.argmax())
        if distance[furthest] > tolerance_mi:
            middle = start + 1 + furthest
            keep[middle] = True
            stack += [(start, middle), (middle, end)]
    return np.flatnonzero(keep)


def shared_fraction(a: RouteLine, b: RouteLine) -> float:
    """How much of route a runs along route b, from 0 to 1.

    Points are matched on a grid of half-mile cells, looking one cell around. That is far
    cheaper than measuring every pair of points and good enough to spot the same road.
    """
    cell = 0.5 / MILES_PER_DEGREE
    stretch = np.cos(np.radians(float(np.mean(a.lat))))

    def cells(line: RouteLine, step: float):
        lat, lon = line.sample(step)
        return np.floor(lat / cell).astype(np.int64), np.floor(lon * stretch / cell).astype(
            np.int64
        )

    width = 1_000_003
    b_row, b_col = cells(b, 0.25)
    occupied = np.unique(
        np.concatenate([(b_row + r) * width + b_col + c for r in (-1, 0, 1) for c in (-1, 0, 1)])
    )
    a_row, a_col = cells(a, 1.0)
    return float(np.isin(a_row * width + a_col, occupied).mean())
