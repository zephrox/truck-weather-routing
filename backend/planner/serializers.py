"""Checks what the page sends, and shapes what it gets back."""

import math
from datetime import UTC, datetime, timedelta

import numpy as np
from rest_framework import serializers

from .domain.checkpoints import DEFAULT_INTERVAL_MI, INTERVALS_MI
from .domain.corridor import HOURS
from .domain.risk import UNKNOWN, RiskLevel
from .providers.open_meteo import VARIABLES, parse_forecast
from .services.places import nearest_city
from .services.plan import MAX_WEATHER_LOOKUPS, Place, Plan, PlannedRoute, Trip
from .services.weather import lookup_point

LEVEL_NAMES = {
    UNKNOWN: "unknown",
    RiskLevel.LOW: "low",
    RiskLevel.MODERATE: "moderate",
    RiskLevel.HIGH: "high",
    RiskLevel.SEVERE: "severe",
    RiskLevel.NO_TRAVEL: "no_travel",
}
MAX_DAYS_AHEAD = 7
MAX_FORECAST_HOURS = 24 * 16
LATE_BY = timedelta(minutes=15)
STRONG_GUST_MPH = 45
CITY_REACH_MI = 15
# Cities this close to either end say nothing about which way a route goes.
VIA_CLEARANCE_MI = 60


class PlaceSerializer(serializers.Serializer):
    label = serializers.CharField(max_length=200)
    lat = serializers.FloatField(min_value=24.3, max_value=49.6)
    lon = serializers.FloatField(min_value=-125.1, max_value=-66.8)

    default_error_messages = {"required": "Choose a place from the list."}


class VisitorWeatherField(serializers.Field):
    """Forecasts the visitor's browser read from Open-Meteo, in that service's own shape."""

    default_error_messages = {"invalid": "The forecast sent by the browser could not be read."}

    def to_internal_value(self, data):
        try:
            points, places = data["points"], data["places"]
            if not len(points) == len(places) <= MAX_WEATHER_LOOKUPS:
                self.fail("invalid")
            hours = {len(place["hourly"][name]) for place in places for name in VARIABLES}
            if len(hours) != 1 or not 0 < max(hours) <= MAX_FORECAST_HOURS:
                self.fail("invalid")
            return {
                lookup_point(lat, lon): parse_forecast(place)
                for (lat, lon), place in zip(points, places, strict=True)
            }
        except (KeyError, TypeError, ValueError, IndexError, OverflowError):
            self.fail("invalid")


class TripSerializer(serializers.Serializer):
    origin = PlaceSerializer()
    destination = PlaceSerializer()
    departure = serializers.RegexField(
        r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$",
        error_messages={"invalid": "Enter a departure date and time."},
    )
    load_lb = serializers.FloatField(
        min_value=0,
        max_value=150_000,
        error_messages={
            "invalid": "Enter the load in pounds, such as 42000.",
            "max_value": "Enter a load of 150,000 lb or less.",
            "min_value": "The load cannot be negative.",
        },
    )
    interval_mi = serializers.ChoiceField(choices=INTERVALS_MI, default=DEFAULT_INTERVAL_MI)
    weather = VisitorWeatherField(required=False)

    def validate_load_lb(self, value):
        if not math.isfinite(value):
            raise serializers.ValidationError("Enter the load in pounds, such as 42000.")
        return value

    def validate(self, data):
        origin, destination = Place(**data["origin"]), Place(**data["destination"])
        if abs(origin.lat - destination.lat) < 0.01 and abs(origin.lon - destination.lon) < 0.01:
            raise serializers.ValidationError(
                {"destination": "Choose a destination different from the origin."}
            )
        try:
            # The time typed is the time at the origin, wherever the browser is.
            departure = datetime.fromisoformat(data["departure"]).replace(tzinfo=origin.zone)
        except ValueError:
            raise serializers.ValidationError(
                {"departure": "Enter a real date and time."}
            ) from None
        now = datetime.now(UTC)
        if departure < now - LATE_BY:
            raise serializers.ValidationError(
                {"departure": "This time has passed at the origin. Choose a later one."}
            )
        if departure > now + timedelta(days=MAX_DAYS_AHEAD):
            raise serializers.ValidationError(
                {"departure": f"Choose a departure within {MAX_DAYS_AHEAD} days."}
            )
        data["trip"] = Trip(origin, destination, departure, data["load_lb"], data["interval_mi"])
        return data


def plan_json(plan: Plan) -> dict:
    recommendation = plan.recommendation
    cities = {route.id: _cities_on(route) for route in plan.routes}
    return {
        "id": plan.id,
        "sample": plan.sample,
        "origin": _place_json(plan.trip.origin),
        "destination": _place_json(plan.trip.destination),
        "departure": plan.trip.departure.isoformat(),
        "departure_zone": plan.trip.departure.tzname(),
        "load_lb": plan.trip.load_lb,
        "interval_mi": plan.interval_mi,
        "slider_hours": HOURS,
        "notices": plan.notices,
        "weather_updated_at": datetime.fromtimestamp(plan.weather.oldest, UTC).isoformat(),
        "recommendation": {
            "outcome": recommendation.outcome,
            "route_id": recommendation.route_id,
            "order": recommendation.order,
            "decided_by": recommendation.decided_by,
            "compared_with": recommendation.compared_with,
        },
        "routes": [_route_json(route, _via(route.id, cities)) for route in plan.routes],
    }


def _place_json(place: Place) -> dict:
    return {"label": place.label, "lat": place.lat, "lon": place.lon}


def _route_json(route: PlannedRoute, via: list[str]) -> dict:
    line, risk = route.line, route.risk
    drawn = line.simplified_index
    levels = [c.assessment.level for c in route.checkpoints]
    gusts = [
        c.conditions.gust_mph for c in route.checkpoints if not math.isnan(c.conditions.gust_mph)
    ]
    strongest = max(gusts, default=0)
    return {
        "id": route.id,
        "via": via,
        "length_mi": round(line.length_mi, 1),
        "duration_s": round(line.duration_s),
        "arrival": route.checkpoints[-1].eta.isoformat(timespec="minutes"),
        "arrival_zone": route.checkpoints[-1].eta.tzname(),
        "worst_level": LEVEL_NAMES[max(levels)],
        "miles_by_level": {
            name: round(risk.miles_by_level.get(level, 0), 1) for level, name in LEVEL_NAMES.items()
        },
        "average_risk": None if risk.average_risk is None else round(risk.average_risk, 2),
        "blocked": risk.blocked,
        "lacks_data": risk.lacks_data,
        "strong_gust_mph": round(strongest) if strongest >= STRONG_GUST_MPH else None,
        "track": {
            "coordinates": np.column_stack([line.lon[drawn], line.lat[drawn]]).round(4).tolist(),
            "miles": line.miles[drawn].round(2).tolist(),
            "seconds": line.seconds[drawn].round().astype(int).tolist(),
        },
        "checkpoints": [_checkpoint_json(c) for c in route.checkpoints],
    }


def _checkpoint_json(checkpoint) -> dict:
    weather, assessment = checkpoint.conditions, checkpoint.assessment
    near = nearest_city(checkpoint.lat, checkpoint.lon)
    return {
        "mile": round(checkpoint.span.mile, 1),
        "start_mile": round(checkpoint.span.start_mile, 2),
        "end_mile": round(checkpoint.span.end_mile, 2),
        "lat": round(checkpoint.lat, 4),
        "lon": round(checkpoint.lon, 4),
        "near": {k: near[k] for k in ("label", "miles")},
        "eta": checkpoint.eta.isoformat(timespec="minutes"),
        "zone": checkpoint.eta.tzname(),
        "level": LEVEL_NAMES[assessment.level],
        "cause": assessment.cause,
        "raised_by_load": assessment.raised_by_load,
        "wind_mph": _number(weather.wind_mph, 1),
        "gust_mph": _number(weather.gust_mph, 1),
        "rain_in_hr": _number(weather.rain_in_hr, 2),
        "snow_in_hr": _number(weather.snow_in_hr, 2),
    }


def _number(value: float, digits: int) -> float | None:
    return None if math.isnan(value) else round(value, digits)


def _cities_on(route: PlannedRoute) -> dict[str, tuple[float, int]]:
    """Cities the route passes, with the mile, leaving out both ends of the trip."""
    cities = {}
    for checkpoint in route.checkpoints:
        mile = checkpoint.span.mile
        if VIA_CLEARANCE_MI < mile < route.line.length_mi - VIA_CLEARANCE_MI:
            near = nearest_city(checkpoint.lat, checkpoint.lon)
            if near["miles"] <= CITY_REACH_MI:
                cities.setdefault(near["label"], (mile, near["population"]))
    return cities


def _via(route_id: str, cities: dict[str, dict]) -> list[str]:
    """Up to two of the largest cities only this route passes, in driving order."""
    elsewhere = {name for other, names in cities.items() if other != route_id for name in names}
    own = {n: v for n, v in cities[route_id].items() if n not in elsewhere} or cities[route_id]
    largest = sorted(own, key=lambda name: -own[name][1])[:2]
    return sorted(largest, key=lambda name: own[name][0])


def corridor_json(grid, levels) -> dict:
    """Cells as runs of consecutive indexes, and one digit per cell for each hour (9 = unknown)."""
    breaks = np.flatnonzero(np.diff(grid.cells) != 1) + 1
    starts = np.concatenate([[0], breaks])
    lengths = np.diff(np.concatenate([starts, [len(grid.cells)]]))
    digits = np.where(levels == UNKNOWN, 9, levels).astype(np.uint8) + ord("0")
    return {
        "bounds": [round(v, 5) for v in (grid.west, grid.south, grid.east, grid.north)],
        "columns": grid.columns,
        "rows": grid.rows,
        "runs": np.column_stack([grid.cells[starts], lengths]).ravel().tolist(),
        "hours": [hour.tobytes().decode("ascii") for hour in digits],
    }
