"""The sample storm: an invented winter storm crossing three routes from Chicago to Denver.

It goes through the same planner as a live trip, so every risk level can be checked on a
calm day. The page always labels it as sample data.
"""

import json
from datetime import datetime, timedelta
from functools import lru_cache
from pathlib import Path

import numpy as np

from planner.domain.forecast import HOUR, Forecast
from planner.domain.geo import MILES_PER_DEGREE, RouteLine, haversine_miles

from .plan import Place, Plan, Trip, build_plan

ROUTES_FILE = Path(__file__).resolve().parent.parent / "data" / "sample_routes.json"
LOAD_LB = 42_000


class SampleRoutes:
    """The three saved routes, whatever is asked."""

    def routes(self, *_args, **_kwargs) -> list[RouteLine]:
        return load_routes()


@lru_cache(maxsize=1)
def load_routes() -> list[RouteLine]:
    routes = json.loads(ROUTES_FILE.read_text())
    return [_line(route) for route in routes]


def _line(route: dict) -> RouteLine:
    lon, lat = np.array(route["coordinates"]).T
    steps = haversine_miles(lat[:-1], lon[:-1], lat[1:], lon[1:])
    miles = np.concatenate([[0], np.cumsum(steps)])
    share = miles / miles[-1]
    return RouteLine(lat, lon, share * route["length_mi"], share * route["duration_s"])


class SampleStorm:
    """A low-pressure centre moving north-east. Snow and wind on its cold side, rain ahead."""

    def __init__(self, departure: float):
        self.departure = departure

    def forecasts(self, points, start: int, end: int) -> list[Forecast]:
        times = np.arange(start, end + 1, HOUR)
        hours = (times - self.departure) / HOUR
        return [self._forecast(lat, lon, start, hours) for lat, lon in points]

    @staticmethod
    def _forecast(lat: float, lon: float, start: int, hours: np.ndarray) -> Forecast:
        center_lat, center_lon = 41.6 + 0.045 * hours, -97.9 + 0.17 * hours
        north = (lat - center_lat) * MILES_PER_DEGREE
        east = (lon - center_lon) * MILES_PER_DEGREE * np.cos(np.radians(lat))

        def blob(north_mi, east_mi, tall, wide):
            return np.exp(-(((north - north_mi) / tall) ** 2) - ((east - east_mi) / wide) ** 2)

        wind = 9 + 41 * blob(62, 40, 185, 125) + 5 * blob(-120, 40, 90, 160)
        snow = 1.7 * blob(70, 10, 95, 120) + 1.75 * blob(-165, 45, 70, 80)
        rain = 0.42 * blob(-60, 215, 110, 95)
        return Forecast(
            start=start,
            wind_mph=wind,
            gust_mph=wind * 1.38,
            rain_in_hr=np.where(rain < 0.01, 0, rain),
            snow_in_hr=np.where(snow < 0.03, 0, snow),
        )


def sample_trip() -> Trip:
    """Leaves Chicago at 06:00 tomorrow, so the dates on screen are always current."""
    origin = Place("Chicago, IL", 41.8781, -87.6298)
    destination = Place("Denver, CO", 39.7392, -104.9903)
    tomorrow = datetime.now(origin.zone) + timedelta(days=1)
    departure = tomorrow.replace(hour=6, minute=0, second=0, microsecond=0)
    return Trip(origin, destination, departure, LOAD_LB, interval_mi=25)


def build_sample_plan() -> Plan:
    trip = sample_trip()
    return build_plan(trip, SampleRoutes(), SampleStorm(trip.departure.timestamp()), sample=True)
