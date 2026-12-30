"""TomTom: truck routes and street addresses."""

import logging
import time
from collections import deque
from datetime import datetime
from threading import Lock
from urllib.parse import quote

import numpy as np
import requests

from planner.domain.geo import METERS_PER_MILE, RouteLine
from planner.errors import NoRoute, RoutingUnavailable

logger = logging.getLogger(__name__)

BASE_URL = "https://api.tomtom.com"
POUNDS_PER_KILOGRAM = 2.20462
EMPTY_TRUCK_LB = 35_000
# A detour only has to pass near its point, so it never forces a truck onto a small road.
DETOUR_RADIUS_M = 25_000


ROUTES_PER_SECOND = 5


class Pace:
    """Holds a request back until sending it keeps within the limit for any one second."""

    # A little over a second, because requests can bunch up on the way there.
    WINDOW_S = 1.1

    def __init__(self, limit: int, clock=time.monotonic, sleep=time.sleep):
        self._sent = deque(maxlen=limit)
        self._clock, self._sleep, self._lock = clock, sleep, Lock()

    def wait(self) -> None:
        with self._lock:
            now = self._clock()
            full = len(self._sent) == self._sent.maxlen
            turn = max(now, self._sent[0] + self.WINDOW_S) if full else now
            self._sent.append(turn)
        if turn > now:
            self._sleep(turn - now)


class TomTom:
    def __init__(self, api_key: str, session: requests.Session | None = None):
        self.api_key = api_key
        self.pace = Pace(ROUTES_PER_SECOND)
        self.session = session or requests.Session()

    def routes(
        self, origin, destination, departure: datetime, load_lb: float, *, alternatives=0, via=None
    ) -> list[RouteLine]:
        """Truck routes between two (lat, lon) points. ``via`` bends the route past a point."""
        stops = [_point(origin), _point(destination)]
        if via is not None:
            stops.insert(1, f"circle({via[0]:.5f},{via[1]:.5f},{DETOUR_RADIUS_M})")
        params = {
            "travelMode": "truck",
            "vehicleCommercial": "true",
            "vehicleWeight": round((load_lb + EMPTY_TRUCK_LB) / POUNDS_PER_KILOGRAM),
            "routeType": "fastest",
            "traffic": "true",
            "maxAlternatives": alternatives,
            "extendedRouteRepresentation": ["distance", "travelTime"],
            # A long route is megabytes as a list of points, and a tenth of that encoded.
            "routeRepresentation": "encodedPolyline",
        }
        if departure > datetime.now(departure.tzinfo):
            params["departAt"] = departure.isoformat(timespec="seconds")
        self.pace.wait()
        body = self._get(f"/routing/1/calculateRoute/{':'.join(stops)}/json", params, timeout=30)
        return [parse_route(route) for route in body.get("routes", [])]

    def addresses(self, query: str, limit: int = 5) -> list[dict]:
        body = self._get(
            f"/search/2/geocode/{quote(query, safe='')}.json",
            {"countrySet": "US", "limit": limit},
            timeout=6,
        )
        return [
            {
                "label": result["address"]["freeformAddress"],
                "lat": result["position"]["lat"],
                "lon": result["position"]["lon"],
            }
            for result in body.get("results", [])
            if result.get("address", {}).get("freeformAddress")
        ]

    def _get(self, path: str, params: dict, timeout: int) -> dict:
        if not self.api_key:
            logger.error("TOMTOM_API_KEY is not set")
            raise RoutingUnavailable("Live routing is not set up on this server yet.")
        try:
            response = self.session.get(
                BASE_URL + path, params={**params, "key": self.api_key}, timeout=timeout
            )
        except requests.RequestException as error:
            # The exception text holds the full address with the key, so only its type is logged.
            logger.warning("TomTom request failed: %s", type(error).__name__)
            raise RoutingUnavailable from None
        if response.ok:
            return response.json()

        code = _error_code(response)
        logger.warning("TomTom answered %s %s", response.status_code, code)
        if code in ("NO_ROUTE_FOUND", "MAP_MATCHING_FAILURE"):
            raise NoRoute
        raise RoutingUnavailable


def _point(place) -> str:
    return f"{place[0]:.5f},{place[1]:.5f}"


def _error_code(response) -> str:
    try:
        return response.json()["detailedError"]["code"]
    except (ValueError, KeyError, TypeError):
        return ""


def _leg_points(leg: dict) -> np.ndarray:
    """Rows of latitude and longitude."""
    if encoded := leg.get("encodedPolyline"):
        return decode_polyline(encoded, leg.get("encodedPolylinePrecision", 5))
    return np.array([(p["latitude"], p["longitude"]) for p in leg["points"]])


def decode_polyline(text: str, precision: int = 5) -> np.ndarray:
    """The encoded polyline format: each step from the last point, in groups of five bits."""
    chunks = np.frombuffer(text.encode("ascii"), dtype=np.uint8).astype(np.int64) - 63
    ends = np.flatnonzero(chunks < 32)
    starts = np.concatenate([[0], ends[:-1] + 1])
    place = np.arange(len(chunks)) - np.repeat(starts, ends - starts + 1)
    values = np.add.reduceat((chunks & 31) << (5 * place), starts)
    steps = np.where(values & 1, ~(values >> 1), values >> 1)
    return steps.reshape(-1, 2).cumsum(axis=0) / 10**precision


def parse_route(route: dict) -> RouteLine:
    lat, lon = np.concatenate([_leg_points(leg) for leg in route["legs"]]).T
    progress = route["progress"]
    index = np.array([p["pointIndex"] for p in progress])
    every = np.arange(len(lat))
    meters = np.interp(every, index, [p["distanceInMeters"] for p in progress])
    seconds = np.interp(every, index, [p["travelTimeInSeconds"] for p in progress])
    return RouteLine(
        lat=lat,
        lon=lon,
        miles=meters / METERS_PER_MILE,
        seconds=seconds,
    )
