"""Place names: suggestions while typing, and the city nearest to a point."""

import csv
import logging
from functools import lru_cache
from pathlib import Path

import numpy as np
from django.core.cache import cache

from planner.domain.geo import haversine_miles
from planner.errors import PlannerError

logger = logging.getLogger(__name__)

CITIES_FILE = Path(__file__).resolve().parent.parent / "data" / "us_cities.csv"
MAX_RESULTS = 6
ADDRESS_CACHE_S = 24 * 3600


@lru_cache(maxsize=1)
def _cities():
    """US cities over 5,000 people, largest first."""
    with CITIES_FILE.open(encoding="utf-8") as file:
        rows = list(csv.DictReader(file))
    labels = [f"{row['name']}, {row['state']}" for row in rows]
    return (
        labels,
        [label.lower().replace(",", "") for label in labels],
        np.array([float(row["lat"]) for row in rows]),
        np.array([float(row["lon"]) for row in rows]),
        np.array([int(row["population"]) for row in rows]),
    )


def suggest(query: str, address_provider) -> list[dict]:
    """Cities come from the bundled list, so typing costs nothing.

    The routing service is asked only for street addresses, or when no city matches.
    """
    query = " ".join(query.split())
    if len(query) < 2:
        return []
    labels, searchable, lat, lon, _ = _cities()
    wanted = query.lower().replace(",", "")
    matches = [i for i, name in enumerate(searchable) if name.startswith(wanted)][:MAX_RESULTS]
    results = [{"label": labels[i], "lat": float(lat[i]), "lon": float(lon[i])} for i in matches]
    if results or len(query) < 4:
        return results
    return _addresses(query, address_provider)


def _addresses(query: str, provider) -> list[dict]:
    key = f"address:{query.lower().encode().hex()[:180]}"
    if (cached := cache.get(key)) is not None:
        return cached
    try:
        results = provider.addresses(query, MAX_RESULTS)
    except PlannerError:
        return []
    cache.set(key, results, ADDRESS_CACHE_S)
    return results


@lru_cache(maxsize=4096)
def nearest_city(lat: float, lon: float) -> dict:
    """The closest city, preferring one a driver would recognise.

    A larger city wins over a suburb unless the suburb is much closer.
    """
    labels, _, city_lat, city_lon, population = _cities()
    box = np.flatnonzero((np.abs(city_lat - lat) < 1.5) & (np.abs(city_lon - lon) < 2))
    if not len(box):
        box = np.arange(len(labels))
    miles = haversine_miles(lat, lon, city_lat[box], city_lon[box])
    score = miles - 6 * np.log10(population[box])
    best = int(score.argmin())
    return {
        "label": labels[box[best]],
        "miles": round(float(miles[best])),
        "population": int(population[box[best]]),
    }
