from functools import lru_cache

from django.conf import settings
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from .providers.open_meteo import OpenMeteo
from .providers.tomtom import TomTom
from .serializers import TripSerializer, corridor_json, plan_json
from .services.places import suggest
from .services.plan import build_corridor, build_plan
from .services.sample import SampleStorm, build_sample_plan


@lru_cache(maxsize=1)
def tomtom() -> TomTom:
    return TomTom(settings.TOMTOM_API_KEY)


@lru_cache(maxsize=1)
def open_meteo() -> OpenMeteo:
    return OpenMeteo()


class HealthView(APIView):
    """Wakes a sleeping server, and tells the host it is running."""

    def get(self, request):
        return Response({"status": "ok"})


class PlacesView(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "places"

    def get(self, request):
        return Response({"places": suggest(request.query_params.get("q", "")[:120], tomtom())})


class PlanView(APIView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "plan"

    def post(self, request):
        serializer = TripSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        plan = build_plan(
            serializer.validated_data["trip"],
            tomtom(),
            open_meteo(),
            visitor_weather=serializer.validated_data.get("weather"),
        )
        # Browsers show these stages in their network panel.
        stages = ", ".join(f"{name};dur={ms:.0f}" for name, ms in plan.timings.items())
        return Response(plan_json(plan), headers={"Server-Timing": stages})


class SamplePlanView(APIView):
    def get(self, request):
        return Response(plan_json(build_sample_plan()))


class CorridorView(APIView):
    def get(self, request, plan_id: str):
        grid, levels = build_corridor(plan_id, open_meteo(), SampleStorm)
        return Response(corridor_json(grid, levels))
