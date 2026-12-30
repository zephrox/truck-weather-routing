"""Open-Meteo: hourly wind, rain and snow for many places at once."""

import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from itertools import batched

import numpy as np
import requests

from planner.domain.forecast import Forecast
from planner.errors import WeatherLimit, WeatherUnavailable

logger = logging.getLogger(__name__)

URL = "https://api.open-meteo.com/v1/forecast"
VARIABLES = ("wind_speed_10m", "wind_gusts_10m", "rain", "showers", "snowfall")
LOCATIONS_PER_REQUEST = 100
TO_INCHES = {"inch": 1.0, "mm": 1 / 25.4, "cm": 1 / 2.54}


class OpenMeteo:
    def __init__(self, session: requests.Session | None = None):
        self.session = session or requests.Session()

    def forecasts(self, points: list[tuple[float, float]], start: int, end: int) -> list[Forecast]:
        """One forecast per point, in the same order, covering start to end (unix time)."""
        if not points:
            return []
        batches = list(batched(points, LOCATIONS_PER_REQUEST, strict=False))
        with ThreadPoolExecutor(max_workers=6) as pool:
            results = pool.map(lambda batch: self._fetch(batch, start, end), batches)
            return [forecast for batch in results for forecast in batch]

    def _fetch(self, points, start: int, end: int) -> list[Forecast]:
        params = {
            "latitude": ",".join(f"{lat:.2f}" for lat, _ in points),
            "longitude": ",".join(f"{lon:.2f}" for _, lon in points),
            "hourly": ",".join(VARIABLES),
            "wind_speed_unit": "mph",
            "precipitation_unit": "inch",
            "timeformat": "unixtime",
            "timezone": "GMT",
            "start_hour": _iso_hour(start),
            "end_hour": _iso_hour(end),
        }
        try:
            response = self.session.get(URL, params=params, timeout=20)
        except requests.RequestException as error:
            logger.warning("Open-Meteo request failed: %s", type(error).__name__)
            raise WeatherUnavailable from None
        if response.status_code == 429:
            logger.warning("Open-Meteo limit: %s", response.text[:200])
            raise WeatherLimit
        if not response.ok:
            logger.warning("Open-Meteo answered %s %s", response.status_code, response.text[:200])
            raise WeatherUnavailable
        body = response.json()
        # A single location comes back as an object rather than a list.
        places = body if isinstance(body, list) else [body]
        if len(places) != len(points):
            logger.warning("Open-Meteo returned %s places for %s", len(places), len(points))
            raise WeatherUnavailable
        return [parse_forecast(place) for place in places]


def _iso_hour(time: int) -> str:
    return datetime.fromtimestamp(time, UTC).strftime("%Y-%m-%dT%H:00")


def parse_forecast(place: dict) -> Forecast:
    hourly, units = place["hourly"], place["hourly_units"]

    def read(name: str) -> np.ndarray:
        return np.array([np.nan if v is None else v for v in hourly[name]], dtype=np.float32)

    def inches(name: str) -> np.ndarray:
        # Units are read from the answer, because snow has its own (cm) when not in inches.
        return read(name) * TO_INCHES[units[name]]

    return Forecast(
        start=int(hourly["time"][0]),
        wind_mph=read("wind_speed_10m"),
        gust_mph=read("wind_gusts_10m"),
        # Open-Meteo's "rain" leaves out showers, which is where thunderstorms show up.
        rain_in_hr=inches("rain") + inches("showers"),
        snow_in_hr=inches("snowfall"),
    )
