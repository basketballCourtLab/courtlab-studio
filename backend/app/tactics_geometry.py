"""Court geometry for spacing metrics and WM-18 window checks.

Coordinates are metres from court centre. Incomplete frames yield no metrics.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from itertools import combinations
from typing import Any

Point = tuple[float, float]

COURT_HALF_LENGTH_M = 14.0
COURT_HALF_WIDTH_M = 7.5
TEAM_SIZE = 5
BLOCKING_ISSUES = frozenset({"missing_players", "uncalibrated"})


def _in_bounds_point(value: Any) -> Point | None:
    if not isinstance(value, (list, tuple)) or len(value) != 2:
        return None
    if any(isinstance(v, bool) or not isinstance(v, (int, float)) for v in value):
        return None
    x, y = float(value[0]), float(value[1])
    # NaN and infinities fail these comparisons too.
    if not (
        -COURT_HALF_LENGTH_M <= x <= COURT_HALF_LENGTH_M
        and -COURT_HALF_WIDTH_M <= y <= COURT_HALF_WIDTH_M
    ):
        return None
    return x, y


def _valid_points(positions: Sequence[dict[str, Any]] | None) -> list[Point] | None:
    if positions is None or len(positions) != 2 * TEAM_SIZE:
        return None
    if len({position.get("player_id") for position in positions}) != len(positions):
        return None
    points = []
    for position in positions:
        point = _in_bounds_point(position.get("xy_m"))
        if point is None:
            return None
        points.append(point)
    return points


def convex_hull_area_m2(points: Sequence[tuple[float, float]]) -> float:
    """Convex hull area; 0.0 without three distinct non-collinear points."""
    ordered = sorted({(float(x), float(y)) for x, y in points})
    if len(ordered) < 3:
        return 0.0

    def half_hull(sequence: Sequence[Point]) -> list[Point]:
        chain: list[Point] = []
        for p in sequence:
            while len(chain) >= 2:
                a, b = chain[-2], chain[-1]
                cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
                if cross > 0:
                    break
                chain.pop()
            chain.append(p)
        return chain[:-1]

    hull = half_hull(ordered) + half_hull(ordered[::-1])
    twice_area = sum(
        x1 * y2 - x2 * y1
        for (x1, y1), (x2, y2) in zip(hull, hull[1:] + hull[:1], strict=True)
    )
    return round(abs(twice_area) / 2, 3)


def _mean(values: Sequence[float]) -> float:
    return round(math.fsum(values) / len(values), 3)


def _extent(points: Sequence[Point], axis: int) -> float:
    values = [point[axis] for point in points]
    return round(max(values) - min(values), 3)


def compute_extended_frame_metrics(
    positions: Sequence[dict[str, Any]],
    players: Sequence[dict[str, Any]] | None = None,
) -> dict[str, Any] | None:
    """Spacing metrics, or None unless all ten players are usable.

    Teams follow ``players`` roles; without ``players`` the first five
    positions are the attack.
    """
    points = _valid_points(positions)
    if points is None:
        return None

    ids = [position.get("player_id") for position in positions]
    if None in ids:
        return None

    if players is None:
        roles = ["attack"] * TEAM_SIZE + ["defense"] * TEAM_SIZE
    else:
        role_by_id = {player.get("id"): player.get("role") for player in players}
        roles = [role_by_id.get(player_id) for player_id in ids]

    attack = [(i, p) for i, p, r in zip(ids, points, roles, strict=True) if r == "attack"]
    defense = [
        (i, p) for i, p, r in zip(ids, points, roles, strict=True) if r == "defense"
    ]
    if len(attack) != TEAM_SIZE or len(defense) != TEAM_SIZE:
        return None

    attack_points = [point for _, point in attack]
    defense_points = [point for _, point in defense]
    attack_nearest = [min(math.dist(p, q) for q in defense_points) for p in attack_points]
    defense_nearest = [
        min(math.dist(p, q) for q in attack_points) for p in defense_points
    ]
    nearest_by_id = {
        player_id: round(distance, 3)
        for (player_id, _), distance in zip(
            attack + defense, attack_nearest + defense_nearest, strict=True
        )
    }

    return {
        "attack_width_m": _extent(attack_points, 1),
        "defense_width_m": _extent(defense_points, 1),
        "attack_length_m": _extent(attack_points, 0),
        "defense_length_m": _extent(defense_points, 0),
        "attack_area_m2": convex_hull_area_m2(attack_points),
        "defense_area_m2": convex_hull_area_m2(defense_points),
        "attack_mean_teammate_distance_m": _mean(
            [math.dist(p, q) for p, q in combinations(attack_points, 2)]
        ),
        "defense_mean_teammate_distance_m": _mean(
            [math.dist(p, q) for p, q in combinations(defense_points, 2)]
        ),
        "attack_mean_nearest_defender_m": _mean(attack_nearest),
        "defense_mean_nearest_opponent_m": _mean(defense_nearest),
        "player_nearest_opponent_m": nearest_by_id,
    }


def is_valid_10player_frame(
    frame: dict[str, Any],
    *,
    scene_review_state: str = "ready",
    scene_issues: Sequence[str] = (),
    scene_calibration_status: str | None = None,
    pipeline_calibration_status: str | None = None,
) -> bool:
    """The one rule for which frames may carry metrics, coverage or WM-18 events."""
    return (
        scene_review_state == "ready"
        and frame.get("review_state") == "ready"
        and "uncalibrated" not in (scene_calibration_status, pipeline_calibration_status)
        and BLOCKING_ISSUES.isdisjoint([*scene_issues, *(frame.get("issues") or ())])
        and frame.get("observation_status") not in ("missing", "estimated")
        and _valid_points(frame.get("positions")) is not None
    )


def consecutive_valid_run_lengths(
    frames: Sequence[dict[str, Any]], step_ms: int = 200, **context: Any
) -> list[int]:
    """Length of the contiguous valid run holding each frame; 0 if it is invalid.

    Frames must also have metrics. ``context`` is the scene and pipeline state
    taken by ``is_valid_10player_frame``.
    """
    lengths = [0] * len(frames)
    start = 0
    for index, frame in enumerate(frames):
        if (
            frame.get("t_ms") is None
            or frame.get("metrics") is None
            or not is_valid_10player_frame(frame, **context)
        ):
            start = index + 1
            continue
        if index > start and frame["t_ms"] - frames[index - 1]["t_ms"] != step_ms:
            start = index
        run = index - start + 1
        lengths[start : index + 1] = [run] * run
    return lengths


def consecutive_valid_run_length_at(
    frames: Sequence[dict[str, Any]],
    center_idx: int,
    step_ms: int = 200,
    **context: Any,
) -> int:
    """Length of the contiguous valid run holding ``center_idx``; 0 if invalid."""
    return consecutive_valid_run_lengths(frames, step_ms, **context)[center_idx]


def find_consecutive_valid_windows(
    frames: Sequence[dict[str, Any]],
    window_size: int = 13,
    step_ms: int = 200,
    **context: Any,
) -> list[int]:
    """Center indices of every window of consecutive, fully valid frames."""
    if window_size < 1:
        raise ValueError("window_size must be at least 1")

    centers: list[int] = []
    index = 0
    lengths = consecutive_valid_run_lengths(frames, step_ms, **context)
    while index < len(lengths):
        run = lengths[index]
        centers.extend(
            first + window_size // 2
            for first in range(index, index + run - window_size + 1)
        )
        index += max(1, run)
    return centers
