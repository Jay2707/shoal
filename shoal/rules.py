"""Analyst-written rules over the same features the model sees. One matcher serves live scoring and backtests."""
import operator

import numpy as np

from .features import FEATURES, IDX
from .world import CAT_IDX

OPS = {">": operator.gt, "≥": operator.ge, "<": operator.lt, "≤": operator.le, "=": operator.eq, "≠": operator.ne}
ACTIONS = ("decline", "review", "approve")

DEFAULTS = [
    ("CVV guessing", "decline", [("online", "=", 1), ("cvv_fails_1h", "≥", 3)], 1),
    ("Impossible travel", "review", [("speed_kmh", ">", 1200), ("km_from_home", ">", 500)], 1),
    ("Device shared by 3+ other cards", "review", [("device_cards", "≥", 3)], 1),
    ("Gift cards from a new device", "review", [("category", "=", "Gift cards"), ("online", "=", 1), ("device_age_h", "<", 24)], 1),
    # the model never saw thefts this large, so on its own it waves them through: test_a_card_cannot_be_emptied_in_one_go
    ("Large magnetic stripe payment", "review", [("swipe", "=", 1), ("amount_vs_avg", "≥", 4)], 1),
    ("Large order from a new device", "review", [("online", "=", 1), ("device_age_h", "<", 24), ("amount_vs_avg", "≥", 5)], 1),
    ("Small tap near home", "approve", [("amount", "<", 10), ("online", "=", 0), ("km_from_home", "<", 30)], 1),
    ("New device, foreign IP, night", "review",
     [("device_age_h", "=", 0), ("ip_foreign", "=", 1), ("local_hour", "≤", 5)], 0),
]


def check(conditions):
    """Raise ValueError unless every condition is something match() can run."""
    if not conditions:
        raise ValueError("A rule needs at least one condition.")
    for field, op, value in conditions:
        if field not in FEATURES:
            raise ValueError(f"Unknown field: {field}")
        if op not in OPS:
            raise ValueError(f"Unknown comparison: {op}")
        if field == "category":
            if value not in CAT_IDX or op not in ("=", "≠"):
                raise ValueError("Category takes = or ≠ and one of the listed categories.")
        elif isinstance(value, (str, bool)) or not np.isfinite(value):
            raise ValueError(f"{FEATURES[field][0]} needs a number.")


def match(conditions, X):
    """Boolean mask of the rows of X (n × features) that meet every condition."""
    hit = np.ones(len(X), dtype=bool)
    for field, op, value in conditions:
        hit &= OPS[op](X[:, IDX[field]], np.float32(CAT_IDX[value] if field == "category" else value))
    return hit


def decide(score, thresholds, hits, frozen=False, blocked=False):
    """Hard blocks, then decline rules, then allow rules, then whichever of model and review rules is stricter."""
    if frozen or blocked or "decline" in hits:
        return "decline"
    if "approve" in hits:
        return "approve"
    if score >= thresholds["decline"]:
        return "decline"
    return "review" if score >= thresholds["review"] or "review" in hits else "approve"
