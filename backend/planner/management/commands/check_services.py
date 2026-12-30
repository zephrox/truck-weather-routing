"""Checks the outside services with the real key: python manage.py check_services"""

import time
from datetime import timedelta

from django.conf import settings
from django.core.cache import cache
from django.core.management.base import BaseCommand
from django.utils import timezone

from planner.domain.alternatives import pick_distinct
from planner.domain.geo import MILES_PER_DEGREE
from planner.errors import PlannerError
from planner.providers.open_meteo import OpenMeteo
from planner.providers.tomtom import TomTom

CHICAGO, DENVER = (41.8781, -87.6298), (39.7392, -104.9903)


class Command(BaseCommand):
    help = "Checks TomTom, Open-Meteo and the cache with real requests."

    def handle(self, **options):
        for name, check in (
            ("TomTom truck routes", self.routes),
            ("Open-Meteo, 100 places", self.weather),
            ("Cache", self.cache),
        ):
            started = time.monotonic()
            try:
                detail, passed = check()
            except PlannerError as error:
                detail, passed = error.message, False
            except Exception as error:  # noqa: BLE001 - a failed check must not stop the rest
                detail, passed = type(error).__name__, False
            style = self.style.SUCCESS if passed else self.style.ERROR
            took = time.monotonic() - started
            self.stdout.write(
                style(f"{'PASS' if passed else 'FAIL'}  {name}: {detail} ({took:.1f}s)")
            )

    def routes(self):
        found = TomTom(settings.TOMTOM_API_KEY).routes(
            CHICAGO, DENVER, timezone.now() + timedelta(days=1), 42_000, alternatives=4
        )
        kept = pick_distinct(found)
        lengths = ", ".join(f"{r.length_mi:.0f} mi in {r.duration_s / 3600:.1f} h" for r in kept)
        return f"{len(found)} returned, {len(kept)} distinct ({lengths})", len(kept) == 3

    def weather(self):
        points = [(41.0, -90 - i * 5 / MILES_PER_DEGREE) for i in range(100)]
        now = int(time.time()) // 3600 * 3600
        forecasts = OpenMeteo().forecasts(points, now, now + 48 * 3600)
        return f"{len(forecasts)} forecasts of {len(forecasts[0].wind_mph)} hours", True

    def cache(self):
        cache.set("check", "ok", 10)
        kind = "Redis" if settings.REDIS_URL else "in memory (REDIS_URL is not set)"
        return kind, cache.get("check") == "ok"
