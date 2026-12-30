from planner.domain.alternatives import fill_up, overlap, pick_distinct
from planner.domain.ranking import Outcome, RouteRisk, recommend
from planner.domain.risk import UNKNOWN, RiskLevel

from .helpers import straight_route

LOW, MODERATE, HIGH, SEVERE, NO_TRAVEL = RiskLevel


def route(name, hours=10, **miles):
    levels = {
        "low": LOW, "moderate": MODERATE, "high": HIGH, "severe": SEVERE,
        "no_travel": NO_TRAVEL, "unknown": UNKNOWN,
    }  # fmt: skip
    return RouteRisk(name, {levels[k]: v for k, v in miles.items()}, hours * 3600)


def decide(*routes):
    result = recommend(list(routes))
    return result.route_id, result.decided_by


def test_severe_miles_come_first():
    slow_and_safe = route("A", hours=20, low=900, high=100)
    assert decide(route("B", hours=8, low=990, severe=10), slow_and_safe) == ("A", "severe_miles")


def test_then_high_miles():
    a = route("A", low=900, severe=50, high=50)
    b = route("B", hours=5, low=880, severe=50, high=70)
    assert decide(b, a) == ("A", "high_miles")


def test_then_average_risk():
    a = route("A", low=950, moderate=50)
    b = route("B", hours=5, low=800, moderate=200)
    assert decide(b, a) == ("A", "average_risk")


def test_then_travel_time():
    assert decide(route("A", hours=9, low=500), route("B", hours=8, low=500)) == (
        "B",
        "travel_time",
    )


def test_the_reason_answers_why_not_the_fastest():
    fastest = route("A", hours=8, low=900, severe=100)
    result = recommend([fastest, route("B", hours=9, low=1000), route("C", hours=10, low=1000)])
    assert (result.order, result.compared_with) == (["B", "C", "A"], "A")
    assert result.decided_by == "severe_miles"


def test_averages_are_compared_to_two_decimals():
    # 0.06 against 0.14 must be decided by risk, not by time.
    a, b = route("A", low=940, moderate=60), route("B", hours=5, low=860, moderate=140)
    assert decide(b, a) == ("A", "average_risk")


def test_no_travel_loses_to_any_open_route():
    blocked = route("A", low=999, no_travel=1)
    assert decide(blocked, route("B", low=500, severe=500)) == ("B", "no_travel")


def test_a_sliver_of_no_travel_is_not_rounded_away():
    assert decide(route("A", low=100.2, no_travel=0.2), route("B", severe=100))[0] == "B"


def test_all_blocked_recommends_nothing():
    result = recommend([route("A", no_travel=5, low=5), route("B", no_travel=1, low=9)])
    assert (result.outcome, result.route_id) == (Outcome.DO_NOT_DEPART, None)


def test_a_route_without_a_forecast_never_beats_known_risk():
    assert decide(route("A", unknown=1000), route("B", low=990, severe=10)) == (
        "B",
        "missing_data",
    )


def test_ten_percent_unknown_is_still_allowed():
    assert recommend([route("A", low=90, unknown=10)]).outcome == Outcome.RECOMMENDED
    assert recommend([route("A", low=89, unknown=11)]).outcome == Outcome.NOT_ENOUGH_DATA


def test_unknown_miles_are_left_out_of_the_average():
    assert route("A", low=50, high=50, unknown=100).average_risk == 1


def test_two_nearly_identical_alternatives_are_not_both_kept():
    fastest = straight_route(500, hours=8)
    north = straight_route(500, hours=8.5, bend=1.0)
    north_again = straight_route(500, hours=8.6, bend=1.001)
    south = straight_route(500, hours=9, bend=-1.0)
    assert overlap(north, north_again) > 0.8
    assert pick_distinct([north_again, north, fastest, south]) == [fastest, north, south]


def test_routes_much_slower_than_the_fastest_are_dropped():
    fastest, slow = straight_route(500, hours=8), straight_route(500, hours=12.1, bend=2)
    assert pick_distinct([fastest, slow]) == [fastest]


def test_a_slower_route_fills_the_third_place_only_up_to_twice_the_time():
    fastest = straight_route(200, hours=3)
    second = straight_route(200, hours=4, bend=1)
    slower = straight_route(200, hours=5.5, bend=-1)
    far_slower = straight_route(200, hours=6.5, bend=2)
    candidates = [far_slower, slower, second, fastest]
    chosen = pick_distinct(candidates)
    assert chosen == [fastest, second]
    assert fill_up(chosen, candidates) == [fastest, second, slower]


def test_the_same_road_never_fills_the_third_place():
    fastest, copy = straight_route(200, hours=3), straight_route(200, hours=3.1)
    assert fill_up([fastest], [fastest, copy]) == [fastest]
