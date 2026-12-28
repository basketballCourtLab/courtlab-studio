"""FIBA 28x15 m spacing metrics (ARCHITECTURE.md section 4).

A frame is 10 players: slots 0-4 offense, 5-9 defense. An unobserved player is
``None`` and is excluded from every metric; it is never treated as (0, 0).
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from typing import Any

Point = Sequence[float] | None
Frame = Sequence[Point]


def _extent(points: list[Sequence[float]], axis: int) -> float | None:
    if len(points) < 2:
        return None
    values = [p[axis] for p in points]
    return round(max(values) - min(values), 3)


def frame_metrics(players: Frame) -> dict[str, Any]:
    offense, defense = players[:5], players[5:10]
    attack = [p for p in offense if p is not None]
    defenders = [p for p in defense if p is not None]

    nearest = [
        round(min(math.dist(p, d) for d in defenders), 3) if p is not None and defenders else None
        for p in offense
    ]
    observed = [(value, slot) for slot, value in enumerate(nearest) if value is not None]
    max_openness, most_open_slot = max(observed, key=lambda o: o[0]) if observed else (None, None)

    return {
        "attack_width_m": _extent(attack, 1),
        "defense_width_m": _extent(defenders, 1),
        "attack_depth_m": _extent(attack, 0),
        "nearest_defender_m": nearest,
        "max_openness_m": max_openness,
        "most_open_slot": most_open_slot,
        "avg_openness_m": round(sum(v for v, _ in observed) / len(observed), 3) if observed else None,
        "missing_count": 10 - len(attack) - len(defenders),
    }
