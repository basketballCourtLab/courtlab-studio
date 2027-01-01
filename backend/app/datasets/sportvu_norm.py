"""INTERNAL ONLY: normalize NBA SportVU tracking to the ACB sample format.

NBA-derived assets must not be redistributed or reach the public demo pipeline.

The sample format matches ACB, but the raw conventions differ. SportVU is 94x50 ft
with a corner origin, and its y sign is reversed here
(``y_m = (0.5 - y_ft / 50.0) * 15.0``). SkillCorner is in feet with a center origin,
and its +y (bottom to top from the broadcast camera) is kept as delivered. Whether the
normalized y axes agree has not been established: verify both against sideline
landmarks before combining the datasets, and only then decide if either needs a flip.
"""

from __future__ import annotations

import math
from bisect import bisect_left
from collections.abc import Mapping, Sequence
from typing import Any

INTERNAL_ONLY = True
PUBLIC_REDISTRIBUTION_ALLOWED = False

_NBA_LENGTH_FT = 94.0
_NBA_WIDTH_FT = 50.0
_FIBA_LENGTH_M = 28.0
_FIBA_WIDTH_M = 15.0
_SOURCE_FRAME_MS = 40
_BALL_ID = -1


def sportvu_ft_to_fiba_m(x_ft: float, y_ft: float) -> tuple[float, float]:
    """Scale corner-origin 94x50 ft coordinates onto the center-origin FIBA court.

    The sign of y is reversed relative to the raw data; see the module docstring
    before mixing this with another source.
    """
    if not (math.isfinite(x_ft) and math.isfinite(y_ft)):
        raise ValueError("coordinates must be finite")
    x_m = (x_ft / _NBA_LENGTH_FT - 0.5) * _FIBA_LENGTH_M
    y_m = (0.5 - y_ft / _NBA_WIDTH_FT) * _FIBA_WIDTH_M
    return (
        round(max(-14.0, min(14.0, x_m)), 3),
        round(max(-7.5, min(7.5, y_m)), 3),
    )


def resample_25hz_to_5hz(
    frames_25hz: Sequence[Mapping[str, Any]], step_ms: int = 200
) -> list[dict[str, Any]]:
    """Pick the nearest source frame for each ``step_ms`` tick from the first frame.

    Each frame needs ``t_ms``; output ``t_ms`` is rebased to the 0, 200, ... grid.
    Positions are never interpolated. Raises ``ValueError`` if timestamps do not
    increase or a tick has no source frame within one 25 Hz period.
    """
    if step_ms <= 0:
        raise ValueError("step_ms must be positive")
    if not frames_25hz:
        return []
    times = [frame["t_ms"] for frame in frames_25hz]
    if any(b <= a for a, b in zip(times, times[1:])):
        raise ValueError("t_ms must be strictly increasing")

    resampled = []
    for tick in range(0, int(times[-1] - times[0]) + 1, step_ms):
        target = times[0] + tick
        right = bisect_left(times, target)
        nearest = min(
            (i for i in (right - 1, right) if 0 <= i < len(times)),
            key=lambda i: abs(times[i] - target),
        )
        if abs(times[nearest] - target) > _SOURCE_FRAME_MS:
            raise ValueError(f"tracking gap at {tick} ms; split the sequence there")
        resampled.append({**frames_25hz[nearest], "t_ms": tick})
    return resampled


def normalize_sportvu_sequence(
    moments: Sequence[Sequence[Any]],
    attack_ids: Sequence[int],
    defense_ids: Sequence[int],
    *,
    confirm_internal_use_only: bool = False,
) -> list[dict[str, Any]]:
    """Normalize raw moments from one period to 5 Hz FIBA-metre samples.

    A moment is ``[period, unix_ms, game_clock, shot_clock, _, entities]`` with
    entities ``[team_id, player_id, x_ft, y_ft, z_ft]`` and the ball as player -1.
    ``positions_m`` lists attackers then defenders; absent players and balls are
    ``None``.
    """
    if confirm_internal_use_only is not True:
        raise PermissionError(
            "NBA SportVU data is internal-only and must not enter public demos; "
            "pass confirm_internal_use_only=True for internal experiments"
        )
    roster = [*attack_ids, *defense_ids]
    if len(attack_ids) != 5 or len(defense_ids) != 5 or len(set(roster)) != 10:
        raise ValueError("roster must be 5 attackers and 5 defenders, all distinct")
    if len({moment[0] for moment in moments}) > 1:
        raise ValueError("sequence must not cross a period boundary")

    frames = []
    for period, unix_ms, game_clock, shot_clock, _, entities in moments:
        located = {
            entity[1]: sportvu_ft_to_fiba_m(entity[2], entity[3])
            for entity in entities
        }
        frames.append(
            {
                "t_ms": unix_ms,
                "period": period,
                "game_clock": game_clock,
                "shot_clock": shot_clock,
                "positions_m": [located.get(player_id) for player_id in roster],
                "ball_xy_m": located.get(_BALL_ID),
            }
        )
    return resample_25hz_to_5hz(frames)
