"""The brief's weather and load rules. Every risk level in the app comes from this file.

The functions accept single numbers or numpy arrays, so checkpoints and heatmap cells
are always judged by the same code.
"""

from dataclasses import dataclass
from enum import IntEnum

import numpy as np


class RiskLevel(IntEnum):
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4


UNKNOWN = -1

# Lower bounds of Moderate, High, Severe and No Travel.
WIND_MPH = (25, 35, 45, 55)
RAIN_IN_HR = (0.10, 0.25, 0.50, 1.00)
SNOW_IN_HR = (0.5, 1.0, 2.0, 3.0)

HEAVY_LOAD_LB = 30_000
VERY_HEAVY_LOAD_LB = 40_000


def wind_level(wind_mph, load_lb):
    """Wind table, then the load rules. No Travel starts at exactly 55 mph."""
    wind = np.asarray(wind_mph, dtype=float)
    level = sum((wind >= bound).astype(int) for bound in WIND_MPH)
    if load_lb > HEAVY_LOAD_LB:
        level = np.where(level == RiskLevel.SEVERE, RiskLevel.NO_TRAVEL, level)
    if load_lb > VERY_HEAVY_LOAD_LB:
        level = np.where(level == RiskLevel.HIGH, RiskLevel.SEVERE, level)
    return np.where(np.isnan(wind), UNKNOWN, level)


def precipitation_level(inches_per_hour, bounds):
    """Rain or snow table. No Travel is "more than" its bound, so the bound stays Severe."""
    # Rounding removes float noise from adding rain and showers (0.1 + 0.2 = 0.30000000000000004).
    rate = np.round(np.asarray(inches_per_hour, dtype=float), 4)
    *lower, no_travel = bounds
    level = sum((rate >= bound).astype(int) for bound in lower) + (rate > no_travel).astype(int)
    return np.where(np.isnan(rate), UNKNOWN, level)


def combined_level(wind_mph, rain_in_hr, snow_in_hr, load_lb):
    """The worst condition wins. Missing data makes the result Unknown, never Low.

    The one exception is No Travel: nothing that is missing could make it worse.
    """
    levels = np.stack(
        np.broadcast_arrays(
            wind_level(wind_mph, load_lb),
            precipitation_level(rain_in_hr, RAIN_IN_HR),
            precipitation_level(snow_in_hr, SNOW_IN_HR),
        )
    )
    worst = levels.max(axis=0)
    missing = (levels == UNKNOWN).any(axis=0) & (worst != RiskLevel.NO_TRAVEL)
    return np.where(missing, UNKNOWN, worst)


@dataclass(frozen=True)
class Conditions:
    """Weather at one place and time. A missing reading is NaN."""

    wind_mph: float
    gust_mph: float
    rain_in_hr: float
    snow_in_hr: float


@dataclass(frozen=True)
class Assessment:
    level: int
    cause: str | None
    raised_by_load: bool

    @property
    def known(self) -> bool:
        return self.level != UNKNOWN


def assess(conditions: Conditions, load_lb: float) -> Assessment:
    [assessment] = assess_all(
        [conditions.wind_mph], [conditions.rain_in_hr], [conditions.snow_in_hr], load_lb
    )
    return assessment


def assess_all(wind_mph, rain_in_hr, snow_in_hr, load_lb: float) -> list[Assessment]:
    """The level at each place, with the weather that set it."""
    rows = zip(
        combined_level(wind_mph, rain_in_hr, snow_in_hr, load_lb).tolist(),
        wind_level(wind_mph, load_lb).tolist(),
        wind_level(wind_mph, 0).tolist(),
        precipitation_level(snow_in_hr, SNOW_IN_HR).tolist(),
        strict=True,
    )
    return [_explain(*row) for row in rows]


def _explain(level: int, wind: int, wind_when_empty: int, snow: int) -> Assessment:
    if level in (UNKNOWN, RiskLevel.LOW):
        return Assessment(level, None, False)
    if wind == level:
        return Assessment(level, "wind", wind > wind_when_empty)
    return Assessment(level, "snow" if snow == level else "rain", False)
