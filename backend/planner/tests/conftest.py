import pytest
from django.core.cache import cache

from planner.services import store


@pytest.fixture(autouse=True)
def empty_cache():
    cache.clear()
    store.forecasts.clear()
    store.plans.clear()
