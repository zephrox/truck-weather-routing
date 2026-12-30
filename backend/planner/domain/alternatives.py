"""Picks three routes that are really different from each other."""

from .geo import RouteLine, shared_fraction

ROUTES_WANTED = 3
MAX_TIME_FACTOR = 1.5
MAX_SHARED = 0.80


def overlap(a: RouteLine, b: RouteLine) -> float:
    """Judged on whichever route shares more, so a short copy cannot hide in a long one."""
    return max(shared_fraction(a, b), shared_fraction(b, a))


def pick_distinct(candidates: list[RouteLine], wanted: int = ROUTES_WANTED) -> list[RouteLine]:
    """The fastest route, then whichever one overlaps least with those already kept."""
    if not candidates:
        return []
    pool = sorted(candidates, key=lambda r: r.duration_s)
    kept = [pool.pop(0)]
    limit = kept[0].duration_s * MAX_TIME_FACTOR
    pool = [route for route in pool if route.duration_s <= limit]
    worst_overlap = [overlap(route, kept[0]) for route in pool]

    while pool and len(kept) < wanted:
        index = min(range(len(pool)), key=worst_overlap.__getitem__)
        if worst_overlap[index] > MAX_SHARED:
            break
        kept.append(pool.pop(index))
        worst_overlap.pop(index)
        worst_overlap = [
            max(previous, overlap(route, kept[-1]))
            for previous, route in zip(worst_overlap, pool, strict=True)
        ]
    return sorted(kept, key=lambda r: r.duration_s)
