"""Picks three routes that are really different from each other."""

from .geo import RouteLine, shared_fraction

ROUTES_WANTED = 3
MAX_TIME_FACTOR = 1.5
MAX_SHARED = 0.80
# Used only when the limits above leave fewer than three routes, as on some short trips.
LOOSE_TIME_FACTOR = 2.0
LOOSE_SHARED = 0.90


def overlap(a: RouteLine, b: RouteLine) -> float:
    """Judged on whichever route shares more, so a short copy cannot hide in a long one."""
    return max(shared_fraction(a, b), shared_fraction(b, a))


def pick_distinct(candidates: list[RouteLine], wanted: int = ROUTES_WANTED) -> list[RouteLine]:
    """The fastest route, then whichever one overlaps least with those already kept."""
    if not candidates:
        return []
    fastest = min(candidates, key=lambda r: r.duration_s)
    return _add_distinct([fastest], candidates, wanted, MAX_TIME_FACTOR, MAX_SHARED)


def fill_up(
    chosen: list[RouteLine], candidates: list[RouteLine], wanted: int = ROUTES_WANTED
) -> list[RouteLine]:
    """Adds slower or more similar routes to the ones chosen, up to the number wanted."""
    return _add_distinct(chosen, candidates, wanted, LOOSE_TIME_FACTOR, LOOSE_SHARED)


def _add_distinct(chosen, candidates, wanted, time_factor, max_shared) -> list[RouteLine]:
    kept = list(chosen)
    limit = min(route.duration_s for route in kept) * time_factor
    pool = sorted(
        (r for r in candidates if r.duration_s <= limit and not any(r is k for k in kept)),
        key=lambda r: r.duration_s,
    )
    worst_overlap = [max(overlap(route, k) for k in kept) for route in pool]

    while pool and len(kept) < wanted:
        index = min(range(len(pool)), key=worst_overlap.__getitem__)
        if worst_overlap[index] > max_shared:
            break
        kept.append(pool.pop(index))
        worst_overlap.pop(index)
        worst_overlap = [
            max(previous, overlap(route, kept[-1]))
            for previous, route in zip(worst_overlap, pool, strict=True)
        ]
    return sorted(kept, key=lambda r: r.duration_s)
