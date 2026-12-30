"""The brief's tables, checked just below, at, and just above every boundary."""

import math

import pytest

from planner.domain.risk import (
    RAIN_IN_HR,
    SNOW_IN_HR,
    UNKNOWN,
    Conditions,
    RiskLevel,
    assess,
    combined_level,
    precipitation_level,
    wind_level,
)

LOW, MODERATE, HIGH, SEVERE, NO_TRAVEL = RiskLevel


@pytest.mark.parametrize(
    ("wind", "level"),
    [
        (0, LOW), (24.9, LOW),
        (25, MODERATE), (34, MODERATE), (34.9, MODERATE),
        (35, HIGH), (44.9, HIGH),
        (45, SEVERE), (54.9, SEVERE),
        (55, NO_TRAVEL), (80, NO_TRAVEL),
    ],
)  # fmt: skip
def test_wind(wind, level):
    assert wind_level(wind, load_lb=0) == level


@pytest.mark.parametrize(
    ("rain", "level"),
    [
        (0, LOW), (0.09, LOW),
        (0.10, MODERATE), (0.24, MODERATE),
        (0.25, HIGH), (0.49, HIGH),
        (0.50, SEVERE), (1.00, SEVERE),
        (1.01, NO_TRAVEL),
    ],
)  # fmt: skip
def test_rain(rain, level):
    assert precipitation_level(rain, RAIN_IN_HR) == level


@pytest.mark.parametrize(
    ("snow", "level"),
    [
        (0, LOW), (0.49, LOW),
        (0.5, MODERATE), (0.99, MODERATE),
        (1.0, HIGH), (1.99, HIGH),
        (2.0, SEVERE), (3.0, SEVERE),
        (3.01, NO_TRAVEL),
    ],
)  # fmt: skip
def test_snow(snow, level):
    assert precipitation_level(snow, SNOW_IN_HR) == level


@pytest.mark.parametrize(
    ("wind", "load", "level"),
    [
        (45, 30_000, SEVERE), (45, 30_001, NO_TRAVEL), (54.9, 30_001, NO_TRAVEL),
        (44.9, 30_001, HIGH),
        (35, 40_000, HIGH), (35, 40_001, SEVERE), (44.9, 40_001, SEVERE),
        (34.9, 80_000, MODERATE),
        (55, 0, NO_TRAVEL),
    ],
)  # fmt: skip
def test_load_rules(wind, load, level):
    assert wind_level(wind, load) == level


def test_float_noise_does_not_cross_a_boundary():
    assert precipitation_level(0.1 + 0.2 - 0.05, RAIN_IN_HR) == HIGH
    assert precipitation_level(0.7 + 0.1 + 0.2, RAIN_IN_HR) == SEVERE


def test_the_worst_condition_wins_and_is_named():
    result = assess(Conditions(wind_mph=30, gust_mph=40, rain_in_hr=0.6, snow_in_hr=0.6), 10_000)
    assert (result.level, result.cause, result.raised_by_load) == (SEVERE, "rain", False)


def test_a_level_raised_by_the_load_says_so():
    heavy = assess(Conditions(40, 50, 0, 0), 42_000)
    light = assess(Conditions(40, 50, 0, 0), 20_000)
    assert (heavy.level, heavy.cause, heavy.raised_by_load) == (SEVERE, "wind", True)
    assert (light.level, light.raised_by_load) == (HIGH, False)


@pytest.mark.parametrize("missing", ["wind_mph", "rain_in_hr", "snow_in_hr"])
def test_missing_data_is_unknown_never_low(missing):
    calm = {"wind_mph": 5, "gust_mph": 8, "rain_in_hr": 0, "snow_in_hr": 0}
    assert assess(Conditions(**{**calm, missing: math.nan}), 20_000).level == UNKNOWN


def test_missing_data_does_not_hide_a_known_no_travel():
    assert assess(Conditions(60, 70, math.nan, 0), 0).level == NO_TRAVEL


def test_many_places_at_once_match_one_at_a_time():
    winds, rains, snows = [10, 40, 48, 60], [0, 0.3, 0, 0], [0.6, 0, 0, 4]
    together = combined_level(winds, rains, snows, 35_000)
    alone = [
        assess(Conditions(w, w, r, s), 35_000).level
        for w, r, s in zip(winds, rains, snows, strict=True)
    ]
    assert together.tolist() == alone == [MODERATE, HIGH, NO_TRAVEL, NO_TRAVEL]
