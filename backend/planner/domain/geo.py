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

    def thinned(self) -> "RouteLine":
        """The same route with about a tenth of the points: its shape, and its time each mile."""
        shape = simplify(self.lat, self.lon, tolerance_mi=0.02)
        each_mile = np.searchsorted(self.miles, np.arange(1, self.length_mi))
        keep = np.union1d(shape, each_mile)
        return RouteLine(self.lat[keep], self.lon[keep], self.miles[keep], self.seconds[keep])

    @cached_property
    def simplified_index(self) -> np.ndarray:
        return simplify(self.lat, self.lon)


def simplify(lat, lon, tolerance_mi: float = 0.06) -> np.ndarray:
    """Douglas-Peucker: indexes of the points needed to draw the line within the tolerance.

    Every stretch is split at its furthest point in the same pass, so numpy does the work
    rather than a Python loop. A cross-country route has over 40,000 points.
    """
    x = np.asarray(lon) * np.cos(np.radians(np.mean(lat))) * MILES_PER_DEGREE
    y = np.asarray(lat) * MILES_PER_DEGREE
    keep = np.array([0, len(x) - 1])
    while True:
        start, end = keep[:-1], keep[1:]
        stretch = np.repeat(np.arange(len(start)), end - start)
        dx, dy = (x[end] - x[start])[stretch], (y[end] - y[start])[stretch]
        px, py = x[:-1] - x[start][stretch], y[:-1] - y[start][stretch]
        length_sq = np.maximum(dx * dx + dy * dy, 1e-18)
        along = np.clip((px * dx + py * dy) / length_sq, 0, 1)
        distance = np.hypot(px - along * dx, py - along * dy)
        furthest = np.maximum.reduceat(distance, start)[stretch]
        split = np.flatnonzero((distance == furthest) & (distance > tolerance_mi))
        if not len(split):
            return keep
        _, first = np.unique(stretch[split], return_index=True)
        keep = np.sort(np.concatenate([keep, split[first]]))


def shared_fraction(a: RouteLine, b: RouteLine) -> float:
    """How much of route a runs along route b, from 0 to 1.

    Points are matched on a grid of half-mile cells, looking one cell around. That is far
    cheaper than measuring every pair of points and good enough to spot the same road.
    """
    cell = 0.5 / MILES_PER_DEGREE
    stretch = np.cos(np.radians(float(np.mean(a.lat))))
    width = 1_000_003

    def cells(line: RouteLine, step: float):
        lat, lon = line.sample(step)
        row, column = np.floor(lat / cell), np.floor(lon * stretch / cell)
        return (row * width + column).astype(np.int64)

    occupied = np.sort(cells(b, 0.25))
    around = np.array([r * width + c for r in (-1, 0, 1) for c in (-1, 0, 1)])
    wanted = cells(a, 1.0)[:, None] + around
    place = np.minimum(np.searchsorted(occupied, wanted), len(occupied) - 1)
    return float((occupied[place] == wanted).any(axis=1).mean())
