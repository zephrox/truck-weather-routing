"""The planner from trip to recommendation, with the outside services replaced."""

from datetime import UTC, datetime

import pytest
from django.core.cache import cache

from planner.domain.forecast import HOUR
from planner.domain.ranking import Outcome
from planner.errors import NoRoute, PlanExpired, WeatherLimit
from planner.services import store, weather
from planner.services.plan import build_corridor, build_plan, find_routes
from planner.services.sample import SampleStorm, build_sample_plan, sample_trip

from .helpers import FakeRoutes, FakeWeather, straight_route, trip


def three_routes(length=300, hours=5):
    return [
        straight_route(length, hours),
        straight_route(length, hours + 0.5, bend=1.2),
        straight_route(length, hours + 1, bend=-1.2),
    ]


def test_weather_is_read_at_arrival_time():
    plan = build_plan(trip(), FakeRoutes(three_routes()), FakeWeather())
    middle = plan.routes[0].checkpoints[6]
    assert middle.span.mile == 150
    assert middle.eta.astimezone(UTC) == datetime(2027, 1, 4, 14, 30, tzinfo=UTC)


def test_the_forecast_is_read_beside_the_road_not_on_the_next_ridge():
    # Seen live on Donner Pass: a point five miles away had a different risk level.
    source = FakeWeather()
    plan = build_plan(trip(), FakeRoutes(three_routes()), source)
    asked = source.requested[0][0]
    for checkpoint in (c for route in plan.routes for c in route.checkpoints):
        nearest = min(asked, key=lambda p: abs(p[0] - checkpoint.lat) + abs(p[1] - checkpoint.lon))
        assert abs(nearest[0] - checkpoint.lat) < 0.006
        assert abs(nearest[1] - checkpoint.lon) < 0.006


def test_the_forecast_reaches_the_end_of_a_late_trip():
    source = FakeWeather()
    departure = trip("2027-01-10T23:00")
    plan = build_plan(departure, FakeRoutes(three_routes(3000, hours=60)), source)
    _, start, end = source.requested[0]
    assert start <= departure.departure.timestamp()
    assert end >= departure.departure.timestamp() + 61 * HOUR
    assert all(c.assessment.known for route in plan.routes for c in route.checkpoints)


def test_arrival_uses_the_local_time_of_each_checkpoint():
    routes = [straight_route(1000, 16, lat=41, lon=-88)]
    plan = build_plan(trip(), FakeRoutes(routes), FakeWeather())
    first, last = plan.routes[0].checkpoints[0].eta, plan.routes[0].checkpoints[-1].eta
    assert first.tzname() == "CST"
    assert (last.tzname(), last.hour, last.day) == ("MST", 21, 4)


def test_a_trip_past_midnight_lands_on_the_next_day():
    plan = build_plan(trip("2027-01-04T20:00"), FakeRoutes(three_routes()), FakeWeather())
    assert plan.routes[0].checkpoints[-1].eta.day == 5


def test_storm_on_the_fastest_route_moves_the_recommendation():
    # The middle of the fastest route is windy; the other two bend around it.
    source = FakeWeather(
        lambda lat, lon: {"wind": 48.0} if 40.8 < lat < 41.3 and -94 < lon < -91.5 else {}
    )
    plan = build_plan(trip(load_lb=20_000), FakeRoutes(three_routes()), source)
    assert plan.recommendation.route_id == "B"
    assert plan.recommendation.decided_by == "severe_miles"
    heavy = build_plan(trip(load_lb=31_000), FakeRoutes(three_routes()), source)
    assert heavy.routes[0].risk.blocked


def test_detours_fill_in_when_alternatives_are_missing():
    fastest, north, south = three_routes()
    provider = FakeRoutes([fastest], detours=[north, south])
    found = find_routes(trip(), provider)
    assert [line.duration_s for line in found] == [
        line.duration_s for line in (fastest, north, south)
    ]
    assert None in provider.calls and len(provider.calls) == 5


def test_the_slow_alternatives_are_skipped_when_detours_are_enough():
    fastest, north, south = three_routes()
    provider = FakeRoutes([fastest], detours=[north, south])
    find_routes(trip(), provider)
    assert provider.calls.count(None) == 1
    short = FakeRoutes([fastest])
    find_routes(trip("2027-01-05T06:00"), short)
    assert short.calls.count(None) == 2


def test_two_routes_are_reported_when_no_third_exists():
    fastest, north, _ = three_routes()
    plan = build_plan(trip(), FakeRoutes([fastest, north]), FakeWeather())
    assert len(plan.routes) == 2
    assert "fewer_routes" in plan.notices


def test_no_route_is_an_error():
    with pytest.raises(NoRoute):
        build_plan(trip(), FakeRoutes([]), FakeWeather())


def test_a_long_trip_at_ten_miles_is_widened_and_says_so():
    routes = [straight_route(2800, 45, lon=-75, bend=b) for b in (0, 3, -3)]
    plan = build_plan(trip(interval_mi=10), FakeRoutes(routes), FakeWeather())
    assert plan.interval_mi == 25
    assert "interval_widened" in plan.notices


def test_an_ordinary_trip_keeps_ten_miles():
    plan = build_plan(trip(interval_mi=10), FakeRoutes(three_routes(1000, 16)), FakeWeather())
    assert plan.interval_mi == 10


def test_the_heatmap_needs_no_more_forecasts_than_the_plan():
    source = FakeWeather()
    plan = build_plan(trip(), FakeRoutes(three_routes()), source)
    build_corridor(plan.id, source, SampleStorm)
    assert len(source.requested) == 1


def test_a_plan_outlives_a_restart_of_the_server():
    source = FakeWeather()
    plan = build_plan(trip(), FakeRoutes(three_routes()), source)
    store.plans.clear()
    store.forecasts.clear()
    build_corridor(plan.id, source, SampleStorm)
    assert len(source.requested) == 1


def test_a_second_search_reuses_the_forecasts():
    source = FakeWeather()
    build_plan(trip(), FakeRoutes(three_routes()), source)
    build_plan(trip(), FakeRoutes(three_routes()), source)
    assert len(source.requested) == 1


def test_an_older_forecast_is_used_when_the_service_fails(monkeypatch):
    build_plan(trip(), FakeRoutes(three_routes()), FakeWeather())
    monkeypatch.setattr(weather, "FRESH_S", -1)
    plan = build_plan(trip(), FakeRoutes(three_routes()), FakeWeather(error=WeatherLimit()))
    assert "stale_weather" in plan.notices


def test_no_forecast_at_all_is_an_error_not_a_guess():
    with pytest.raises(WeatherLimit):
        build_plan(trip(), FakeRoutes(three_routes()), FakeWeather(error=WeatherLimit()))


def test_the_heatmap_covers_49_hours_and_uses_the_load():
    source = FakeWeather(lambda lat, lon: {"wind": 40.0})
    for load, level in ((20_000, 2), (42_000, 3)):
        plan = build_plan(trip(load_lb=load), FakeRoutes(three_routes()), source)
        grid, levels = build_corridor(plan.id, source, SampleStorm)
        assert levels.shape == (49, len(grid.cells))
        assert (levels == level).all()


@pytest.mark.parametrize("interval", [10, 25, 50])
@pytest.mark.parametrize("length", [300, 1100, 2800, 3600])
def test_a_search_never_exceeds_the_call_budget(length, interval):
    source = FakeWeather()
    routes = [straight_route(length, length / 62, lon=-70, bend=b) for b in (0, 3, -3)]
    plan = build_plan(trip(interval_mi=interval), FakeRoutes(routes), source)
    build_corridor(plan.id, source, SampleStorm)
    assert sum(len(points) for points, _, _ in source.requested) <= 500


def test_an_expired_plan_has_no_heatmap():
    plan = build_plan(trip(), FakeRoutes(three_routes()), FakeWeather())
    cache.clear()
    store.plans.clear()
    with pytest.raises(PlanExpired):
        build_corridor(plan.id, FakeWeather(), SampleStorm)


def test_the_sample_storm_shows_every_level():
    plan = build_sample_plan()
    levels = {c.assessment.level for route in plan.routes for c in route.checkpoints}
    assert levels == {0, 1, 2, 3, 4}
    assert plan.recommendation.outcome == Outcome.RECOMMENDED
    assert plan.recommendation.route_id == "B"
    assert plan.recommendation.decided_by == "severe_miles"


def test_sample_routes_and_weather_never_reach_a_live_search():
    build_sample_plan()
    provider, source = FakeRoutes(three_routes()), FakeWeather()
    plan = build_plan(sample_trip(), provider, source)
    assert provider.calls and source.requested
    assert plan.routes[0].line.length_mi == 300
