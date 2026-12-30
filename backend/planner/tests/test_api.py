from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from django.test import Client

from planner import views

from .helpers import FakeRoutes, FakeWeather, straight_route

CHICAGO = {"label": "Chicago, IL", "lat": 41.8781, "lon": -87.6298}
DENVER = {"label": "Denver, CO", "lat": 39.7392, "lon": -104.9903}


@pytest.fixture
def client(monkeypatch):
    routes = [straight_route(300, 5 + i / 2, bend=b) for i, b in enumerate((0, 1.2, -1.2))]
    provider, source = FakeRoutes(routes), FakeWeather()
    monkeypatch.setattr(views, "tomtom", lambda: provider)
    monkeypatch.setattr(views, "open_meteo", lambda: source)
    return Client()


def local_time(zone="America/Chicago", **ahead) -> str:
    return (datetime.now(ZoneInfo(zone)) + timedelta(**ahead)).strftime("%Y-%m-%dT%H:%M")


def compare(client, **changes):
    body = {
        "origin": CHICAGO, "destination": DENVER, "departure": local_time(days=1),
        "load_lb": 42_000, "interval_mi": 25,
    } | changes  # fmt: skip
    return client.post("/api/plans", body, content_type="application/json")


def test_a_plan_and_its_heatmap(client):
    response = compare(client)
    assert response.status_code == 200
    plan = response.json()
    assert [route["id"] for route in plan["routes"]] == ["A", "B", "C"]
    assert plan["recommendation"]["route_id"] == "A"
    track = plan["routes"][0]["track"]
    assert len(track["coordinates"]) == len(track["miles"]) == len(track["seconds"])

    heatmap = client.get(f"/api/plans/{plan['id']}/corridor").json()
    cells = sum(heatmap["runs"][1::2])
    assert len(heatmap["hours"]) == 49
    assert {len(hour) for hour in heatmap["hours"]} == {cells}


def test_the_departure_is_local_to_the_origin(client):
    departure = local_time(days=1)
    plan = compare(client, departure=departure).json()
    assert plan["departure"].startswith(departure)
    assert plan["departure_zone"] in ("CST", "CDT")


@pytest.mark.parametrize(
    ("changes", "field"),
    [
        ({"departure": local_time(hours=-1)}, "departure"),
        ({"departure": local_time(days=8)}, "departure"),
        ({"departure": "tomorrow"}, "departure"),
        ({"departure": "2027-02-31T06:00"}, "departure"),
        ({"load_lb": -5}, "load_lb"),
        ({"load_lb": "heavy"}, "load_lb"),
        ({"destination": CHICAGO}, "destination"),
        ({"origin": {"label": "Dhaka", "lat": 23.8, "lon": 90.4}}, "origin"),
        ({"interval_mi": 30}, "interval_mi"),
    ],
)
def test_mistakes_point_at_their_field(client, changes, field):
    response = compare(client, **changes)
    assert response.status_code == 400
    assert response.json()["error"]["field"] == field


def test_a_departure_a_few_minutes_ago_is_accepted(client):
    assert compare(client, departure=local_time(minutes=-10)).status_code == 200


def test_an_unknown_plan_says_it_expired(client):
    response = client.get("/api/plans/missing/corridor")
    assert response.status_code == 410
    assert response.json()["error"]["code"] == "plan_expired"


def test_cities_are_suggested_largest_first(client):
    places = client.get("/api/places", {"q": "kansas c"}).json()["places"]
    assert [place["label"] for place in places] == ["Kansas City, MO", "Kansas City, KS"]


def test_the_sample_is_labelled(client):
    assert client.get("/api/plans/sample").json()["sample"] is True
