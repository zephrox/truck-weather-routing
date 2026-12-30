"""Where weather is sampled along a route, and how much road each sample stands for."""

from dataclasses import dataclass
from itertools import pairwise

import numpy as np

INTERVALS_MI = (10, 25, 50)
DEFAULT_INTERVAL_MI = 25


@dataclass(frozen=True)
class CheckpointSpan:
    """A checkpoint and the stretch of road it represents, in miles from the origin."""

    mile: float
    start_mile: float
    end_mile: float

    @property
    def miles(self) -> float:
        return self.end_mile - self.start_mile


def place_checkpoints(length_mi: float, interval_mi: float) -> list[CheckpointSpan]:
    """The origin, every interval, and the destination.

    Each checkpoint covers the road halfway to its neighbours, so the spans always add
    up to the length of the route.
    """
    miles = list(np.arange(0, length_mi, interval_mi, dtype=float))
    if length_mi - miles[-1] < 0.05 and len(miles) > 1:
        miles.pop()
    miles.append(length_mi)
    edges = [0.0, *((a + b) / 2 for a, b in pairwise(miles)), length_mi]
    return [
        CheckpointSpan(float(mile), float(start), float(end))
        for mile, start, end in zip(miles, edges[:-1], edges[1:], strict=True)
    ]
