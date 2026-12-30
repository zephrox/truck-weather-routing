"""A small in-memory layer in front of the shared cache.

One server process answers everyone, so what it just worked out is usually still in memory.
Reading that back is far quicker than fetching and unpacking it from Redis, which stays the
copy that survives a restart.
"""

import time
from collections import OrderedDict
from threading import Lock

from django.core.cache import cache


class LocalFirst:
    def __init__(self, max_entries: int):
        self.max_entries = max_entries
        self._entries: OrderedDict[str, tuple[float, object]] = OrderedDict()
        self._lock = Lock()

    def get_many(self, keys) -> dict:
        now = time.time()
        found = {}
        with self._lock:
            for key in keys:
                entry = self._entries.get(key)
                if entry and entry[0] > now:
                    self._entries.move_to_end(key)
                    found[key] = entry[1]
        if missing := [key for key in keys if key not in found]:
            found |= cache.get_many(missing)
        return found

    def get(self, key: str):
        return self.get_many([key]).get(key)

    def set_many(self, values: dict, seconds: int) -> None:
        until = time.time() + seconds
        with self._lock:
            for key, value in values.items():
                self._entries[key] = (until, value)
                self._entries.move_to_end(key)
            while len(self._entries) > self.max_entries:
                self._entries.popitem(last=False)
        cache.set_many(values, seconds)

    def set(self, key: str, value, seconds: int) -> None:
        self.set_many({key: value}, seconds)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()


# Sized for a 512 MB server: a forecast is about 2 KB, a plan's routes a few hundred KB.
forecasts = LocalFirst(max_entries=6000)
plans = LocalFirst(max_entries=60)
