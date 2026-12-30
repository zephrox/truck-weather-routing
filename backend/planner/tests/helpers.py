from datetime import datetime

import numpy as np

from planner.domain.forecast import HOUR, Forecast
from planner.domain.geo import MILES_PER_DEGREE, RouteLine
from planner.services.plan import Place, Trip

CHICAGO = Place("Chicago, IL", 41.8781, -87.6298)
DENVER = Place("Denver, CO", 39.7392, -104.9903)


def straight_route(length_mi=100.0, hours=2.0, lat=41.0, lon=-90.0, bend=0.0) -> RouteLine:
    """Runs west along a parallel. ``bend`` pushes the middle north, in degrees."""
    share = np.linspace(0, 1, 201)
    width = length_mi / MILES_PER_DEGREE / np.cos(np.radians(lat))
    return RouteLine(
        lat=lat + bend * np.sin(np.pi * share),
        lon=lon - width * share,
        miles=length_mi * share,
        seconds=hours * HOUR * share,
    )


def steady_forecast(start: int, hours: int, wind=5.0, rain=0.0, snow=0.0, gust=8.0) -> Forecast:
    return Forecast(
        start, *(np.full(hours + 1, float(value)) for value in (wind, gust, rain, snow))
    )


def trip(departure="2027-01-04T06:00", load_lb=20_000, interval_mi=25) -> Trip:
    when = datetime.fromisoformat(departure).replace(tzinfo=CHICAGO.zone)
    return Trip(CHICAGO, DENVER, when, load_lb, interval_mi)


class FakeRoutes:
    """Answers like the routing service: first the alternatives, then each detour."""

    def __init__(self, alternatives, detours=()):
        self.alternatives, self.detours = alternatives, list(detours)
        self.calls = []

    def routes(self, origin, destination, departure, load_lb, *, alternatives=0, via=None):
        self.calls.append(via)
        if via is None:
            return list(self.alternatives)
        return [self.detours.pop(0)] if self.detours else []


class FakeWeather:
    def __init__(self, conditions=lambda lat, lon: {}, error=None):
        self.conditions, self.error = conditions, error
        self.requested = []

    def forecasts(self, points, start, end):
        if self.error:
            raise self.error
        self.requested.append((points, start, end))
        hours = (end - start) // HOUR
        return [steady_forecast(start, hours, **self.conditions(lat, lon)) for lat, lon in points]
