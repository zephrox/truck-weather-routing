"""Builds a plan: three routes, weather at each arrival time, risk, and a recommendation."""

import logging
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from functools import partial
from typing import Protocol
from zoneinfo import ZoneInfo

import numpy as np
from django.core.cache import cache
from tzfpy import get_tz

from planner.domain.alternatives import ROUTES_WANTED, fill_up, pick_distinct
from planner.domain.checkpoints import INTERVALS_MI, CheckpointSpan, place_checkpoints
from planner.domain.corridor import (
    HOURS,
    build_grid,
    edge_points,
    hourly_levels,
)
from planner.domain.forecast import HOUR
from planner.domain.geo import MILES_PER_DEGREE, RouteLine
from planner.domain.ranking import RouteRisk, recommend
from planner.domain.risk import Assessment, Conditions, assess
from planner.errors import NoRoute, PlanExpired, RoutingUnavailable

from .weather import WeatherResult, get_forecasts, lookup_point

logger = logging.getLogger(__name__)

PLAN_KEEP_S = 2 * HOUR
ROUTES_KEEP_S = 15 * 60
MAX_WEATHER_LOOKUPS = 500
DETOUR_SHARES = (0.10, 0.15, 0.20)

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


@dataclass(frozen=True)
class SavedPlan:
    """What the heatmap request needs to pick up where the plan left off."""

    lines: list[RouteLine]
    points: list[tuple[float, float]]
    departure: float
    load_lb: float
    sample: bool


def zone_at(lat: float, lon: float) -> ZoneInfo:
    return ZoneInfo(get_tz(lon, lat) or "UTC")


def build_plan(
    trip: Trip, route_provider: RouteProvider, weather_source: WeatherSource, *, sample=False
) -> Plan:
    lines = find_routes(trip, route_provider, use_cache=not sample)
    interval = _affordable_interval(lines, trip.interval_mi)
    spans = [place_checkpoints(line.length_mi, interval) for line in lines]
    positions = [
        np.column_stack(line.position_at([span.mile for span in route_spans]))
        for line, route_spans in zip(lines, spans, strict=True)
    ]
    points = {lookup_point(lat, lon) for route in positions for lat, lon in route}

    departure = trip.departure.timestamp()
    end = departure + max(HOURS * HOUR, *(line.duration_s for line in lines))
    weather = get_forecasts(points, departure, end, weather_source, use_cache=not sample)

    routes = []
    for route_id, line, route_spans, places in zip("ABC", lines, spans, positions, strict=False):
        checkpoints = [
            _checkpoint(span, lat, lon, line, trip, weather)
            for span, (lat, lon) in zip(route_spans, places.tolist(), strict=True)
        ]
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
    )
    saved = SavedPlan(lines, sorted(points), departure, trip.load_lb, sample)
    cache.set(f"plan1:{plan.id}", saved, PLAN_KEEP_S)
    return plan


def build_corridor(plan_id: str, weather_source: WeatherSource, sample_storm):
    """The heatmap for a plan: its grid and the risk level of every cell for 49 hours."""
    saved: SavedPlan | None = cache.get(f"plan1:{plan_id}")
    if saved is None:
        raise PlanExpired
    points = {*saved.points, *(lookup_point(*p) for p in edge_points(saved.lines))}
    end = saved.departure + HOURS * HOUR
    weather = get_forecasts(
        points,
        saved.departure,
        end,
        sample_storm(saved.departure) if saved.sample else weather_source,
        use_cache=not saved.sample,
    )
    grid = build_grid(saved.lines)
    ordered = sorted(points)
    levels = hourly_levels(
        grid, ordered, [weather.forecasts[p] for p in ordered], saved.departure, saved.load_lb
    )
    return grid, levels


def find_routes(trip: Trip, provider: RouteProvider, *, use_cache: bool = True) -> list[RouteLine]:
    """Three distinct routes: the service's own alternatives first, then detours."""
    key = (
        "routes2:"
        + ":".join(f"{v:.4f}" for v in (*trip.origin.position, *trip.destination.position))
        + f":{trip.departure.timestamp() // 900:.0f}:{trip.load_lb:.0f}"
    )
    if use_cache and (saved := cache.get(key)):
        return saved

    ask = (trip.origin.position, trip.destination.position, trip.departure, trip.load_lb)
    candidates = provider.routes(*ask, alternatives=4)
    if not candidates:
        raise NoRoute
    chosen = pick_distinct(candidates)
    for share in DETOUR_SHARES:
        if len(chosen) >= ROUTES_WANTED:
            break
        # Both sides at once, because each answer can take a few seconds.
        with ThreadPoolExecutor(max_workers=2) as pool:
            for found in pool.map(partial(_detour, provider, ask), _beside(chosen[0], share)):
                candidates += found
        chosen = pick_distinct(candidates)
    if len(chosen) < ROUTES_WANTED:
        chosen = fill_up(chosen, candidates)
    if use_cache:
        cache.set(key, chosen, ROUTES_KEEP_S)
    return chosen


def _detour(provider: RouteProvider, ask: tuple, via: tuple[float, float]) -> list[RouteLine]:
    try:
        return provider.routes(*ask, via=via)
    except (NoRoute, RoutingUnavailable):
        logger.info("Detour skipped: no road near %.2f,%.2f", *via)
        return []


def _beside(line: RouteLine, share: float) -> list[tuple[float, float]]:
    """A point on each side of the route's middle, offset by a share of the trip length."""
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


def _checkpoint(span, lat, lon, line: RouteLine, trip: Trip, weather: WeatherResult) -> Checkpoint:
    eta = trip.departure.astimezone(UTC) + timedelta(seconds=float(line.seconds_at(span.mile)))
    conditions = weather.forecasts[lookup_point(lat, lon)].at(eta.timestamp())
    return Checkpoint(
        span=span,
        lat=lat,
        lon=lon,
        eta=eta.astimezone(zone_at(lat, lon)),
        conditions=conditions,
        assessment=assess(conditions, trip.load_lb),
    )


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
