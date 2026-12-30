"""Forecasts through the cache, so nearby checkpoints and repeat searches share calls."""

import time
from dataclasses import dataclass

from planner.domain.forecast import HOUR, Forecast
from planner.errors import WeatherError

from . import store

FRESH_S = 30 * 60
KEEP_S = 6 * HOUR

Point = tuple[float, float]


def lookup_point(lat: float, lon: float) -> Point:
    """Rounded to 0.01 degrees, under a mile.

    US weather models resolve about 2 miles, and in mountains a coarser point can land on a
    ridge with a different forecast from the road.
    """
    return round(float(lat), 2), round(float(lon), 2)


@dataclass(frozen=True)
class WeatherResult:
    forecasts: dict[Point, Forecast]
    oldest: float  # unix time of the oldest forecast used
    stale: bool


def get_forecasts(
    points: set[Point],
    start: float,
    end: float,
    provider,
    *,
    use_cache: bool = True,
    from_visitor: dict[Point, Forecast] | None = None,
) -> WeatherResult:
    """Forecasts for every point from start to end.

    When the weather service fails, a forecast up to six hours old is used instead, and the
    page is told its age. A point with neither is an error, never a guess.

    The free weather limit counts per address, and a free host shares its address with other
    apps. So the error lists what is missing, and the visitor's browser may send it back as
    ``from_visitor``. That is used for their own plan and never put in the shared cache.
    """
    now = time.time()
    # One hour more on each side: a reading needs the hour before and the hour after it.
    first = int(start // HOUR) * HOUR - HOUR
    last = int(end // HOUR) * HOUR + 2 * HOUR

    if not use_cache:
        ordered = sorted(points)
        fetched = provider.forecasts(ordered, first, last)
        return WeatherResult(dict(zip(ordered, fetched, strict=True)), now, stale=False)

    keys = {_key(point): point for point in points}
    saved = {
        keys[key]: entry
        for key, entry in store.forecasts.get_many(list(keys)).items()
        if entry[1].covers(first + HOUR, last - HOUR)
    }
    for point, forecast in (from_visitor or {}).items():
        if point in points and forecast.covers(first + HOUR, last - HOUR):
            saved[point] = (now, forecast)
    needed = sorted(p for p in points if p not in saved or now - saved[p][0] > FRESH_S)
    stale = False
    if needed:
        try:
            fetched = provider.forecasts(needed, first, last)
        except WeatherError as error:
            if missing := [point for point in needed if point not in saved]:
                error.request = {"points": missing, "start": first, "end": last}
                raise
            stale = True
        else:
            fresh = {p: (now, f) for p, f in zip(needed, fetched, strict=True)}
            store.forecasts.set_many({_key(p): entry for p, entry in fresh.items()}, KEEP_S)
            saved |= fresh
    return WeatherResult(
        forecasts={point: saved[point][1] for point in points},
        oldest=min((saved[p][0] for p in points), default=now),
        stale=stale,
    )


def _key(point: Point) -> str:
    return f"wx2:{point[0]:.2f}:{point[1]:.2f}"
