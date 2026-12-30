"""Reading the outside services' answers, from the shapes in their documentation."""

from datetime import UTC, datetime, timedelta

import numpy as np
import pytest
import requests

from planner.errors import NoRoute, RoutingUnavailable, WeatherLimit
from planner.providers.open_meteo import OpenMeteo, parse_forecast
from planner.providers.tomtom import Pace, TomTom, decode_polyline


class Answer:
    def __init__(self, body, status=200):
        self.body, self.status_code, self.text = body, status, str(body)
        self.ok = status < 400

    def json(self):
        return self.body


class Session:
    def __init__(self, *answers):
        self.answers, self.calls = list(answers), []

    def get(self, url, params, timeout):
        self.calls.append((url, params))
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer


ROUTE = {
    "legs": [{"points": [{"latitude": 41.0 + i / 10, "longitude": -90.0} for i in range(5)]}],
    "progress": [
        {"pointIndex": 0, "distanceInMeters": 0, "travelTimeInSeconds": 0},
        {"pointIndex": 2, "distanceInMeters": 16093.44, "travelTimeInSeconds": 600},
        {"pointIndex": 4, "distanceInMeters": 48280.32, "travelTimeInSeconds": 1200},
    ],
}
SOON = datetime.now(UTC) + timedelta(days=1)


def test_route_times_come_from_the_progress_list():
    [route] = TomTom("key", Session(Answer({"routes": [ROUTE]}))).routes(
        (41, -90), (42, -90), SOON, 42_000
    )
    assert route.miles.tolist() == pytest.approx([0, 5, 10, 20, 30])
    assert route.seconds.tolist() == [0, 300, 600, 900, 1200]


def test_an_encoded_line_gives_the_same_route_as_a_list_of_points():
    # The worked example from the format's own documentation.
    text = "_p~iF~ps|U_ulLnnqC_mqNvxq`@"
    expected = [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]
    assert decode_polyline(text) == pytest.approx(np.array(expected))
    encoded = {
        "legs": [{"encodedPolyline": text, "encodedPolylinePrecision": 5}],
        "progress": [
            {"pointIndex": 0, "distanceInMeters": 0, "travelTimeInSeconds": 0},
            {"pointIndex": 2, "distanceInMeters": 16093.44, "travelTimeInSeconds": 600},
        ],
    }
    [route] = TomTom("key", Session(Answer({"routes": [encoded]}))).routes(
        (38, -120), (43, -126), SOON, 0
    )
    assert route.lat[1] == pytest.approx(40.7)
    assert route.miles.tolist() == pytest.approx([0, 5, 10])


def test_the_vehicle_weight_is_truck_and_load_in_kilograms():
    session = Session(Answer({"routes": []}))
    TomTom("key", session).routes((41, -90), (42, -90), SOON, 42_000, alternatives=4)
    params = session.calls[0][1]
    assert params["vehicleWeight"] == pytest.approx(77_000 / 2.20462, abs=1)
    assert params["travelMode"] == "truck"
    assert params["maxAlternatives"] == 4


@pytest.mark.parametrize("code", ["NO_ROUTE_FOUND", "MAP_MATCHING_FAILURE"])
def test_unreachable_places_are_explained(code):
    session = Session(Answer({"detailedError": {"code": code, "message": ""}}, 400))
    with pytest.raises(NoRoute):
        TomTom("key", session).routes((41, -90), (42, -90), SOON, 0)


def test_a_network_failure_never_logs_the_key(caplog):
    session = Session(requests.ConnectionError("https://api.tomtom.com/?key=secret-key"))
    with pytest.raises(RoutingUnavailable):
        TomTom("secret-key", session).routes((41, -90), (42, -90), SOON, 0)
    assert "secret-key" not in caplog.text


def place(units=None, **hourly):
    base = {
        "time": [0, 3600],
        "wind_speed_10m": [10, None],
        "wind_gusts_10m": [15, 20],
        "rain": [0.1, 0.0],
        "showers": [0.2, 0.0],
        "snowfall": [2.54, 0.0],
    }
    default = {name: "inch" for name in ("rain", "showers", "snowfall")}
    return {"hourly": base | hourly, "hourly_units": default | (units or {})}


def test_showers_count_as_rain_and_gaps_stay_missing():
    forecast = parse_forecast(place())
    assert forecast.rain_in_hr[0] == pytest.approx(0.3)
    assert np.isnan(forecast.wind_mph[1])


def test_snow_in_centimetres_is_converted():
    assert parse_forecast(place({"snowfall": "cm"})).snow_in_hr[0] == pytest.approx(1.0)


def test_many_places_are_split_into_requests_and_kept_in_order():
    points = [(40.0, -90.0 - i / 10) for i in range(150)]
    session = Session(Answer([place()] * 100), Answer([place()] * 50))
    assert len(OpenMeteo(session).forecasts(points, 0, 7200)) == 150
    assert {len(p["latitude"].split(",")) for _, p in session.calls} == {100, 50}


def test_the_rate_limit_is_recognised():
    with pytest.raises(WeatherLimit):
        OpenMeteo(Session(Answer({"error": True}, 429))).forecasts([(40, -90)], 0, 3600)


def test_a_sixth_route_request_waits_for_its_turn():
    waits = []
    pace = Pace(5, clock=lambda: 100.0, sleep=waits.append)
    for _ in range(5):
        pace.wait()
    assert waits == []
    pace.wait()
    pace.wait()
    assert waits == pytest.approx([1.1, 1.1])
