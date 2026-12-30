import math

import numpy as np
import pytest

from planner.domain.checkpoints import INTERVALS_MI, place_checkpoints
from planner.domain.forecast import HOUR, Forecast
from planner.domain.geo import RouteLine, simplify

NOON = 1_798_632_000 // HOUR * HOUR


@pytest.mark.parametrize("interval", INTERVALS_MI)
@pytest.mark.parametrize("length", [4.2, 25, 100, 100.4, 987.6, 2800])
def test_spans_add_up_to_the_route(length, interval):
    spans = place_checkpoints(length, interval)
    assert spans[0].mile == 0
    assert spans[-1].mile == length
    assert sum(span.miles for span in spans) == pytest.approx(length)
    assert all(a.end_mile == b.start_mile for a, b in zip(spans, spans[1:], strict=False))


def test_a_destination_on_the_interval_is_not_sampled_twice():
    assert [span.mile for span in place_checkpoints(100, 25)] == [0, 25, 50, 75, 100]


def forecast():
    hours = np.arange(5, dtype=float)
    return Forecast(NOON, wind_mph=hours * 10, gust_mph=hours, rain_in_hr=hours, snow_in_hr=hours)


def test_twenty_past_two_reads_the_three_oclock_total():
    # Totals are stamped at the END of their hour, so 14:00 to 15:00 is stamped 15:00.
    reading = forecast().at(NOON + 2 * HOUR + 20 * 60)
    assert reading.rain_in_hr == reading.snow_in_hr == 3
    assert reading.wind_mph == pytest.approx(20 + 10 / 3)


def test_on_the_hour_uses_that_hours_wind_and_the_hour_ahead():
    reading = forecast().at(NOON + 2 * HOUR)
    assert (reading.wind_mph, reading.rain_in_hr) == (20, 3)


@pytest.mark.parametrize("hours", [-1.5, 4.5, 30])
def test_outside_the_forecast_is_missing(hours):
    assert math.isnan(forecast().at(NOON + hours * HOUR).rain_in_hr)


def test_simplifying_keeps_ends_and_corners():
    lat, lon = np.array([40, 40, 40, 41]), np.array([-90, -91, -92, -92])
    assert simplify(lat, lon).tolist() == [0, 2, 3]


def test_thinning_keeps_the_shape_the_length_and_the_arrival_times():
    share = np.linspace(0, 1, 40_000)
    route = RouteLine(
        lat=41 + 0.4 * np.sin(share * 40),
        lon=-90 - 15 * share,
        miles=900 * share,
        seconds=50_000 * (share + 0.05 * np.sin(share * 60)),
    )
    thin = route.thinned()
    assert len(thin.lat) < len(route.lat) / 8
    assert (thin.length_mi, thin.duration_s) == (route.length_mi, route.duration_s)
    miles = np.linspace(0, 900, 333)
    assert np.abs(thin.seconds_at(miles) - route.seconds_at(miles)).max() < 5
    for ours, full in zip(thin.position_at(miles), route.position_at(miles), strict=True):
        assert np.abs(ours - full).max() * 69 < 0.05
