"""Errors the page can explain to the driver. Each has a stable code and a plain message."""

import logging

from rest_framework.exceptions import Throttled, ValidationError
from rest_framework.response import Response
from rest_framework.views import exception_handler as default_handler

logger = logging.getLogger(__name__)


class PlannerError(Exception):
    code = "server_error"
    status = 500
    message = "Something went wrong on the server. Try again."

    def __init__(self, message: str | None = None, field: str | None = None):
        self.message = message or self.message
        self.field = field
        super().__init__(self.message)


class NoRoute(PlannerError):
    code, status = "no_route", 422
    message = "No truck route connects these two places. Try a nearby city or a street address."


class RoutingUnavailable(PlannerError):
    code, status = "routing_unavailable", 502
    message = "The routing service did not answer. Your trip details are still here, so try again."


class WeatherError(PlannerError):
    """The forecast could not be read from here. ``request`` lets the browser read it instead."""

    request: dict | None = None


class WeatherUnavailable(WeatherError):
    code, status = "weather_unavailable", 502
    message = "The weather service did not answer. Your trip details are still here, so try again."


class WeatherLimit(WeatherError):
    code, status = "weather_limit", 503
    message = "The free weather service has reached its limit. Wait a minute, then try again."


class PlanExpired(PlannerError):
    code, status = "plan_expired", 410
    message = "This plan has expired. Compare the routes again to refresh it."


def _first_error(detail) -> tuple[str | None, str]:
    """The first problem in a nested validation error, with the field it belongs to."""
    if isinstance(detail, dict):
        field, inner = next(iter(detail.items()))
        return (None if field == "non_field_errors" else field), _first_error(inner)[1]
    if isinstance(detail, list):
        return _first_error(detail[0])
    return None, str(detail)


def exception_handler(exc, context):
    if isinstance(exc, PlannerError):
        response = _response(exc.code, exc.message, exc.status, exc.field)
        if isinstance(exc, WeatherError) and exc.request:
            response.data["weather_request"] = exc.request
        return response
    if isinstance(exc, ValidationError):
        field, message = _first_error(exc.detail)
        return _response("invalid_trip", message, 400, field)
    if isinstance(exc, Throttled):
        wait = int(exc.wait or 60)
        return _response(
            "too_many_requests", f"Too many searches. Try again in {wait} seconds.", 429
        )
    response = default_handler(exc, context)
    if response is None:
        logger.exception("Unhandled error")
        return _response(PlannerError.code, PlannerError.message, 500)
    return response


def _response(code: str, message: str, status: int, field: str | None = None) -> Response:
    return Response({"error": {"code": code, "message": message, "field": field}}, status=status)
