"""An hourly forecast for one place, and how to read it at any moment."""

from dataclasses import dataclass

import numpy as np

from .risk import Conditions

HOUR = 3600


READINGS = ("wind_mph", "gust_mph", "rain_in_hr", "snow_in_hr")


@dataclass(frozen=True)
class Forecast:
    """Hourly readings. ``start`` is the unix time of the first one.

    Wind is the speed at the stamped hour. Rain, snow and gusts describe the hour that
    ENDS at the stamp, so the 15:00 value covers 14:00 to 15:00.
    """

    start: int
    wind_mph: np.ndarray
    gust_mph: np.ndarray
    rain_in_hr: np.ndarray
    snow_in_hr: np.ndarray

    def at(self, time: float) -> Conditions:
        found = read_forecasts([self], [[time]])
        return Conditions(**{name: float(found[name][0, 0]) for name in READINGS})

    def covers(self, start: float, end: float) -> bool:
        return self.start <= start and self.start + (len(self.wind_mph) - 1) * HOUR >= end


def read_forecasts(forecasts: list[Forecast], times) -> dict[str, np.ndarray]:
    """Conditions with a row per forecast and a column per unix time.

    ``times`` is one list for every forecast, or a row for each. Anything outside a
    forecast is NaN. Forecasts for the same hours are read together, which matters when a
    search has hundreds of them.
    """
    times = np.asarray(times, dtype=float)
    times = np.broadcast_to(times, (len(forecasts), times.shape[-1]))
    found = {name: np.empty(times.shape) for name in READINGS}

    groups: dict[tuple[int, int], list[int]] = {}
    for row, forecast in enumerate(forecasts):
        groups.setdefault((forecast.start, len(forecast.wind_mph)), []).append(row)
    for (start, _), rows in groups.items():
        hourly = {n: np.stack([getattr(forecasts[row], n) for row in rows]) for n in READINGS}
        position = (times[rows] - start) / HOUR
        before = np.floor(position).astype(int)
        hour_ending = before + 1
        share = position - before

        wind_before = _read(hourly["wind_mph"], before)
        # Exactly on the hour the next reading is not needed, so it may be missing.
        wind_after = np.where(share == 0, wind_before, _read(hourly["wind_mph"], hour_ending))
        found["wind_mph"][rows] = wind_before + (wind_after - wind_before) * share
        for name in READINGS[1:]:
            found[name][rows] = _read(hourly[name], hour_ending)
    return found


def _read(values: np.ndarray, index: np.ndarray) -> np.ndarray:
    count = values.shape[1]
    inside = (index >= 0) & (index < count)
    return np.where(
        inside, np.take_along_axis(values, np.clip(index, 0, count - 1), axis=1), np.nan
    )
