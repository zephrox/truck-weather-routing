"""Builds a plan: three routes, weather at each arrival time, risk, and a recommendation."""

import logging
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Protocol
from zoneinfo import ZoneInfo

import numpy as np
from tzfpy import get_tz

from planner.domain.alternatives import ROUTES_WANTED, fill_up, pick_distinct
from planner.domain.checkpoints import INTERVALS_MI, CheckpointSpan, place_checkpoints
from planner.domain.corridor import (
    HOURS,
    build_grid,
    edge_points,
    hourly_levels,
)
from planner.domain.forecast import HOUR, read_forecasts
from planner.domain.geo import MILES_PER_DEGREE, RouteLine, haversine_miles
from planner.domain.ranking import RouteRisk, recommend
from planner.domain.risk import Assessment, Conditions, assess_all
from planner.errors import NoRoute, PlanExpired, RoutingUnavailable

from . import store
from .weather import WeatherResult, get_forecasts, lookup_point

logger = logging.getLogger(__name__)

PLAN_KEEP_S = 2 * HOUR
ROUTES_KEEP_S = 15 * 60
MAX_WEATHER_LOOKUPS = 500
# How far to the side of the direct way a detour goes, as a share of the trip length.
FIRST_DETOUR_SHARES = (0.10, 0.15)
WIDER_DETOUR_SHARES = (0.20, 0.30)

LONG_DRIVE_H = 11
LEGAL_LOAD_LB = 45_000


class RouteProvider(Protocol):
    def routes(
        self, origin, destination, departure, load_lb, *, alternatives=0, via=None
    ) -> list[RouteLine]: ...


class WeatherSource(Protocol):
    def forecasts(self, points, start: int, end: int) -> list: ...


@dataclass(frozen=True)
class Place:
    label: str
    lat: float
    lon: float

    @property
    def position(self) -> tuple[float, float]:
        return self.lat, self.lon

    @property
    def zone(self) -> ZoneInfo:
        return zone_at(self.lat, self.lon)


@dataclass(frozen=True)
class Trip:
    origin: Place
    destination: Place
    departure: datetime  # with the origin's time zone
    load_lb: float
    interval_mi: int


@dataclass(frozen=True)
class Checkpoint:
    span: CheckpointSpan
    lat: float
    lon: float
    eta: datetime  # in the checkpoint's own time zone
    conditions: Conditions
    assessment: Assessment


@dataclass(frozen=True)
class PlannedRoute:
    id: str
    line: RouteLine
    checkpoints: list[Checkpoint]
    risk: RouteRisk


@dataclass(frozen=True)
class Plan:
    id: str
    trip: Trip
    interval_mi: int
    routes: list[PlannedRoute]
    recommendation: object
    weather: WeatherResult
    notices: list[str]
    sample: bool
    timings: dict[str, float]  # milliseconds for each stage


class Stopwatch:
    def __init__(self):
        self.laps: dict[str, float] = {}
        self._last = time.perf_counter()

    def lap(self, name: str) -> None:
        now = time.perf_counter()
        self.laps[name], self._last = (now - self._last) * 1000, now


@dataclass(frozen=True)
class SavedPlan:
    """What the heatmap request needs to pick up where the plan left off."""

    lines: list[RouteLine]
    points: list[tuple[float, float]]
    departure: float
    load_lb: float
    sample: bool
    visitor_weather: dict | None


def zone_at(lat: float, lon: float) -> ZoneInfo:
    return ZoneInfo(get_tz(lon, lat) or "UTC")


def build_plan(
    trip: Trip,
    route_provider: RouteProvider | None,
    weather_source: WeatherSource,
    *,
    sample_lines: list[RouteLine] | None = None,
    visitor_weather: dict | None = None,
) -> Plan:
    """A live plan, or the sample when its saved routes are given. The sample is never cached."""
    watch = Stopwatch()
    sample = sample_lines is not None
    lines = find_routes(trip, route_provider) if sample_lines is None else sample_lines
    watch.lap("routes")
    interval = _affordable_interval(lines, trip.interval_mi)
    spans = [place_checkpoints(line.length_mi, interval) for line in lines]
    positions = [
        np.column_stack(line.position_at([span.mile for span in route_spans]))
        for line, route_spans in zip(lines, spans, strict=True)
    ]
    # The heatmap's points are fetched here too, so it is ready the moment it is asked for.
    points = {lookup_point(lat, lon) for route in positions for lat, lon in route}
    points |= {lookup_point(*p) for p in edge_points(lines)}

    departure = trip.departure.timestamp()
    end = departure + max(HOURS * HOUR, *(line.duration_s for line in lines))
    weather = get_forecasts(
        points,
        departure,
        end,
        weather_source,
        use_cache=not sample,
        from_visitor=visitor_weather,
    )
    watch.lap("weather")

    routes = []
    for route_id, line, route_spans, places in zip("ABC", lines, spans, positions, strict=False):
        checkpoints = _checkpoints(route_spans, places.tolist(), line, trip, weather)
        routes.append(
            PlannedRoute(route_id, line, checkpoints, _route_risk(route_id, line, checkpoints))
        )

    plan = Plan(
        id=uuid.uuid4().hex,
        trip=trip,
        interval_mi=interval,
        routes=routes,
        recommendation=recommend([route.risk for route in routes]),
        weather=weather,
        notices=_notices(trip, interval, lines, weather),
        sample=sample,
        timings=watch.laps,
    )
    saved = SavedPlan(lines, sorted(points), departure, trip.load_lb, sample, visitor_weather)
    store.plans.set(f"plan3:{plan.id}", saved, PLAN_KEEP_S)
    watch.lap("risk")
    return plan


def build_corridor(plan_id: str, weather_source: WeatherSource, sample_storm):
    """The heatmap for a plan: its grid and the risk level of every cell for 49 hours."""
    saved: SavedPlan | None = store.plans.get(f"plan3:{plan_id}")
    if saved is None:
        raise PlanExpired
    end = saved.departure + HOURS * HOUR
    weather = get_forecasts(
        set(saved.points),
        saved.departure,
        end,
        sample_storm(saved.departure) if saved.sample else weather_source,
        use_cache=not saved.sample,
        from_visitor=saved.visitor_weather,
    )
    grid = build_grid(saved.lines)
    levels = hourly_levels(
        grid,
        saved.points,
        [weather.forecasts[p] for p in saved.points],
        saved.departure,
        saved.load_lb,
    )
    return grid, levels


def find_routes(trip: Trip, provider: RouteProvider) -> list[RouteLine]:
    """Three distinct routes: the fastest, and detours to either side of the direct way.

    They are asked for at the same moment, because each answer can take seconds. The routing
    service's own alternatives take it several times longer to work out and are often the
    same road, so they are only asked for, with wider detours, when three are not found.
    """
    key = (
        "routes3:"
        + ":".join(f"{v:.4f}" for v in (*trip.origin.position, *trip.destination.position))
        + f":{trip.departure.timestamp() // 900:.0f}:{trip.load_lb:.0f}"
    )
    if saved := store.plans.get(key):
        return saved

    ask = (trip.origin.position, trip.destination.position, trip.departure, trip.load_lb)
    direct = _direct(trip)
    with ThreadPoolExecutor(max_workers=5) as pool:
        main = pool.submit(provider.routes, *ask)
        early = [
            pool.submit(_optional, provider, ask, via=via)
            for share in FIRST_DETOUR_SHARES
            for via in _beside(direct, share)
        ]
        candidates = main.result()
        if not candidates:
            raise NoRoute
        for found in early:
            candidates += found.result()
        chosen = pick_distinct(candidates)
        if len(chosen) < ROUTES_WANTED:
            wider = [via for share in WIDER_DETOUR_SHARES for via in _beside(chosen[0], share)]
            more = [pool.submit(_optional, provider, ask, via=via) for via in wider]
            candidates += _optional(provider, ask, alternatives=4)
            for found in more:
                candidates += found.result()
            chosen = pick_distinct(candidates)
    if len(chosen) < ROUTES_WANTED:
        chosen = fill_up(chosen, candidates)
    chosen = [line.thinned() for line in chosen]
    store.plans.set(key, chosen, ROUTES_KEEP_S)
    return chosen


def _optional(provider: RouteProvider, ask: tuple, **options) -> list[RouteLine]:
    """More routes to choose from. The plan goes on without them."""
    try:
        return provider.routes(*ask, **options)
    except (NoRoute, RoutingUnavailable):
        logger.info("No extra route for %s", options)
        return []


def _direct(trip: Trip) -> RouteLine:
    """The straight line between both ends, to place detours before any route is known."""
    lat, lon = np.array([trip.origin.position, trip.destination.position]).T
    length = float(haversine_miles(lat[0], lon[0], lat[1], lon[1]))
    return RouteLine(lat, lon, np.array([0, length]), np.array([0, length]))


def _beside(line: RouteLine, share: float) -> list[tuple[float, float]]:
    """A point on each side of the line's middle, offset by a share of its length."""
    lat, lon = (float(v) for v in line.position_at(line.length_mi / 2))
    stretch = np.cos(np.radians(lat))
    east = (line.lon[-1] - line.lon[0]) * stretch
    north = line.lat[-1] - line.lat[0]
    length = max(float(np.hypot(east, north)), 1e-6)
    offset = share * line.length_mi / MILES_PER_DEGREE
    return [
        (lat + side * offset * east / length, lon - side * offset * north / length / stretch)
        for side in (1, -1)
    ]


def _affordable_interval(lines: list[RouteLine], requested: int) -> int:
    """The interval asked for, or the next one that fits the weather service's limit."""
    edges = len(edge_points(lines))
    for interval in INTERVALS_MI:
        if interval < requested:
            continue
        points = set()
        for line in lines:
            miles = [span.mile for span in place_checkpoints(line.length_mi, interval)]
            points |= {lookup_point(*p) for p in zip(*line.position_at(miles), strict=True)}
        if len(points) + edges <= MAX_WEATHER_LOOKUPS:
            return interval
    return INTERVALS_MI[-1]


def _checkpoints(spans, places, line: RouteLine, trip: Trip, weather: WeatherResult):
    """The weather and risk at each checkpoint, at the moment the truck gets there."""
    seconds = line.seconds_at([span.mile for span in spans])
    found = read_forecasts(
        [weather.forecasts[lookup_point(lat, lon)] for lat, lon in places],
        (trip.departure.timestamp() + seconds)[:, None],
    )
    readings = {name: values[:, 0].tolist() for name, values in found.items()}
    assessments = assess_all(
        readings["wind_mph"], readings["rain_in_hr"], readings["snow_in_hr"], trip.load_lb
    )
    departure = trip.departure.astimezone(UTC)
    return [
        Checkpoint(
            span=span,
            lat=lat,
            lon=lon,
            eta=(departure + timedelta(seconds=after)).astimezone(zone_at(lat, lon)),
            conditions=Conditions(**{name: values[row] for name, values in readings.items()}),
            assessment=assessments[row],
        )
        for row, (span, (lat, lon), after) in enumerate(
            zip(spans, places, seconds.tolist(), strict=True)
        )
    ]


def _route_risk(route_id: str, line: RouteLine, checkpoints: list[Checkpoint]) -> RouteRisk:
    miles: dict[int, float] = {}
    for checkpoint in checkpoints:
        level = checkpoint.assessment.level
        miles[level] = miles.get(level, 0) + checkpoint.span.miles
    return RouteRisk(route_id, miles, line.duration_s)


def _notices(trip: Trip, interval: int, lines: list[RouteLine], weather: WeatherResult):
    longest = max(line.duration_s for line in lines) / HOUR
    checks = {
        "interval_widened": interval != trip.interval_mi,
        "fewer_routes": len(lines) < ROUTES_WANTED,
        "beyond_slider": longest > HOURS,
        "long_drive": min(line.duration_s for line in lines) / HOUR > LONG_DRIVE_H,
        "heavy_load": trip.load_lb > LEGAL_LOAD_LB,
        "stale_weather": weather.stale,
    }
    return [name for name, applies in checks.items() if applies]
