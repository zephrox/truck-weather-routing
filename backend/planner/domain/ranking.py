"""Which route to recommend, following the order given in the brief."""

from dataclasses import dataclass
from enum import StrEnum

from .risk import UNKNOWN, RiskLevel

MAX_UNKNOWN_SHARE = 0.10


@dataclass(frozen=True)
class RouteRisk:
    """Miles of a route at each level, plus the numbers used to rank it."""

    route_id: str
    miles_by_level: dict[int, float]
    duration_s: float

    @property
    def length_mi(self) -> float:
        return sum(self.miles_by_level.values())

    @property
    def blocked(self) -> bool:
        # Checked before any rounding: one No Travel checkpoint is enough.
        return self.miles_by_level.get(RiskLevel.NO_TRAVEL, 0) > 0

    @property
    def unknown_share(self) -> float:
        return self.miles_by_level.get(UNKNOWN, 0) / self.length_mi

    @property
    def lacks_data(self) -> bool:
        return self.unknown_share > MAX_UNKNOWN_SHARE

    @property
    def average_risk(self) -> float | None:
        """Low to No Travel as 0 to 4, weighted by miles. Unknown miles are left out."""
        known = {k: v for k, v in self.miles_by_level.items() if k != UNKNOWN}
        total = sum(known.values())
        return sum(level * miles for level, miles in known.items()) / total if total else None

    def rounded_miles(self, level: int) -> int:
        return round(self.miles_by_level.get(level, 0))


class Outcome(StrEnum):
    RECOMMENDED = "recommended"
    DO_NOT_DEPART = "do_not_depart"
    NOT_ENOUGH_DATA = "not_enough_data"


@dataclass(frozen=True)
class Recommendation:
    outcome: Outcome
    order: list[str]
    route_id: str | None = None
    decided_by: str | None = None
    compared_with: str | None = None


# Applied one at a time. A later rule counts only when every earlier one is tied.
RULES = (
    ("no_travel", lambda r: r.blocked),
    ("missing_data", lambda r: r.lacks_data),
    ("severe_miles", lambda r: r.rounded_miles(RiskLevel.SEVERE)),
    ("high_miles", lambda r: r.rounded_miles(RiskLevel.HIGH)),
    (
        "average_risk",
        lambda r: float("inf") if r.average_risk is None else round(r.average_risk, 2),
    ),
    ("travel_time", lambda r: r.duration_s),
)


def recommend(routes: list[RouteRisk]) -> Recommendation:
    ranked = sorted(routes, key=lambda r: tuple(rule(r) for _, rule in RULES))
    order = [r.route_id for r in ranked]
    best = ranked[0]
    if best.blocked:
        return Recommendation(Outcome.DO_NOT_DEPART, order)
    if best.lacks_data:
        return Recommendation(Outcome.NOT_ENOUGH_DATA, order)
    if len(ranked) == 1:
        return Recommendation(Outcome.RECOMMENDED, order, best.route_id)

    # The useful question is "why not the fastest one?". If the best route is also the
    # fastest, it is compared with the next best instead.
    fastest = min(ranked, key=lambda r: r.duration_s)
    other = ranked[1] if fastest is best else fastest
    decided_by = next((name for name, rule in RULES if rule(best) != rule(other)), "travel_time")
    return Recommendation(Outcome.RECOMMENDED, order, best.route_id, decided_by, other.route_id)
