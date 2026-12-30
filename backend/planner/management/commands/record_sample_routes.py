"""Replaces the sample's hand-placed roads with real ones: manage.py record_sample_routes

Only the roads are recorded. The storm stays invented and labelled as sample data.
"""

import json

import numpy as np
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from planner.providers.tomtom import TomTom
from planner.services.plan import find_routes
from planner.services.sample import ROUTES_FILE, sample_trip


class Command(BaseCommand):
    help = "Records three real truck routes from Chicago to Denver for the sample storm."

    def handle(self, **options):
        routes = find_routes(sample_trip(), TomTom(settings.TOMTOM_API_KEY))
        if len(routes) != 3:
            raise CommandError(f"Found {len(routes)} distinct routes instead of 3; nothing saved.")
        data = [
            {
                "length_mi": round(route.length_mi, 1),
                "duration_s": round(route.duration_s),
                "coordinates": np.column_stack([route.lon, route.lat])[route.simplified_index]
                .round(4)
                .tolist(),
            }
            for route in routes
        ]
        ROUTES_FILE.write_text(json.dumps(data))
        self.stdout.write(self.style.SUCCESS("Saved. Run the tests, then commit the file."))
