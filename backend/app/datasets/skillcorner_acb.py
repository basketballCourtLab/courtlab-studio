"""SkillCorner open data (Liga ACB 2025-26, 10 games) adapter.

Pure functions over already-loaded JSON; nothing here touches the network.
Extrapolated positions are always distinguishable from measured ones, and a
player or ball that is absent from tracking stays ``None``.
"""

from __future__ import annotations

import csv
import math
from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from ..schemas import Result

# Revision of SkillCorner/opendata-basketball that courtlab-ai's world_model.py pins.
SKILLCORNER_PINNED_REV = "4bbed2e35e8fdd2cf083e8c8b280b3e5381a2c66"

TRAIN_GAME_IDS = (114243, 114234, 114169, 114099, 114086, 178442)
VAL_GAME_IDS = (179612, 184439)
TEST_GAME_IDS = (188630, 191313)
ALL_ACB_GAME_IDS = TRAIN_GAME_IDS + VAL_GAME_IDS + TEST_GAME_IDS

FEET_TO_METERS = 0.3048
COURT_HALF_LENGTH_M = 14.0
COURT_HALF_WIDTH_M = 7.5

FRAME_MS = 40  # 25 Hz source
STEP_FRAMES = 5  # 25 Hz -> 5 Hz
INTERVAL_MS = FRAME_MS * STEP_FRAMES
HISTORY_OFFSETS = tuple(range(-50, 1, STEP_FRAMES))  # 11 frames, 2.0 s
FUTURE_OFFSETS = tuple(range(5, 26, STEP_FRAMES))  # 5 frames, 1.0 s
DEFAULT_ANCHOR_OFFSET_FRAMES = -STEP_FRAMES  # history ends before the release
MAX_SEGMENT_MS = 30_000

Split = Literal["train", "val", "test"]
Action = Literal["pass", "drive", "shot"]
XY = tuple[float, float]

_SPLITS: dict[Split, tuple[int, ...]] = {
    "train": TRAIN_GAME_IDS,
    "val": VAL_GAME_IDS,
    "test": TEST_GAME_IDS,
}
_EVENT_TABLES = ("passes", "drives", "dribbles", "shots", "chances")
# event table -> (action label, field naming the acting player)
_ACTION_TABLES: dict[str, tuple[Action, str]] = {
    "passes": ("pass", "passerId"),
    "drives": ("drive", "ballhandlerId"),
    "shots": ("shot", "shooterId"),
}

_ATTRIBUTION = "SkillCorner Open Data Basketball (Liga ACB 2025-26)"
_CAVEAT = (
    "ACB 2025-26 공개 10경기 범위의 데이터이며 개별 선수 스타일 모델링을 지원하지 않습니다. "
    "Scope: 10 open ACB games; does not support individual player-style modeling."
)
_CAVEAT_EXTRAPOLATED = (
    " 화면 밖 추정 위치가 포함되어 검토가 필요합니다. Includes extrapolated positions."
)


# --- Match-level splits ------------------------------------------------------


def get_match_split(game_id: int) -> Split:
    """Return the one split a match belongs to; unknown matches are an error."""
    matches = [split for split, ids in _SPLITS.items() if game_id in ids]
    if len(matches) != 1:
        raise ValueError(
            f"game {game_id!r} must belong to exactly one ACB split, found {matches}"
        )
    return matches[0]


def split_games_by_match(game_ids: Iterable[int]) -> dict[Split, tuple[int, ...]]:
    """Partition whole matches into splits, rejecting repeated or unknown ids.

    Takes game ids only: frames and overlapping windows must inherit the split
    of their match (``ActionWindow.split``) and never be split themselves.
    """
    groups: dict[Split, list[int]] = {split: [] for split in _SPLITS}
    seen: set[int] = set()
    for game_id in game_ids:
        if game_id in seen:
            raise ValueError(f"game {game_id!r} is listed more than once")
        seen.add(game_id)
        groups[get_match_split(game_id)].append(game_id)
    return {split: tuple(ids) for split, ids in groups.items()}


# --- Field normalization -----------------------------------------------------


def load_player_id_aliases(csv_path: str | Path) -> dict[int, int]:
    """Read ``player_id -> canonical_player_id``; a missing file means no aliases."""
    path = Path(csv_path)
    if not path.is_file():
        return {}
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return {
            int(row["player_id"]): int(row["canonical_player_id"])
            for row in csv.DictReader(handle)
        }


def normalize_is_detected(value: Any) -> bool:
    """Normalize the player int flag and the ball float flag to ``bool``.

    A missing flag is not evidence of a measurement, so ``None`` is ``False``.
    """
    if value is None:
        return False
    if value == 1:
        return True
    if value == 0:
        return False
    raise ValueError(f"isDetected must be 0 or 1, got {value!r}")


def skillcorner_ft_to_fiba_m(x_ft: float, y_ft: float) -> XY:
    """Convert center-origin feet to metres, clamped to the FIBA court.

    Axis directions are kept as delivered: +y runs from the bottom to the top of
    the view from the broadcast camera. ``sportvu_norm.sportvu_ft_to_fiba_m`` starts
    from a corner origin and reverses the sign of y
    (``y_m = (0.5 - y_ft / 50.0) * 15.0``). That difference alone does not show
    whether the normalized y axes agree: verify both against sideline landmarks
    before combining the datasets, and only then decide if either needs a flip.
    """
    if not (math.isfinite(x_ft) and math.isfinite(y_ft)):
        raise ValueError("coordinates must be finite")
    return (
        _clamp_round(x_ft * FEET_TO_METERS, COURT_HALF_LENGTH_M),
        _clamp_round(y_ft * FEET_TO_METERS, COURT_HALF_WIDTH_M),
    )


def _clamp_round(value: float, limit: float) -> float:
    return round(max(-limit, min(limit, value)), 3)


def _canonical_id(value: Any, aliases: Mapping[int, int] | None) -> int | None:
    if value is None:
        return None
    player_id = int(value)
    return aliases.get(player_id, player_id) if aliases else player_id


def _frame_players(frame: Mapping[str, Any]) -> list[Mapping[str, Any]]:
    return [*(frame.get("homePlayers") or []), *(frame.get("awayPlayers") or [])]


def _players_by_id(
    frame: Mapping[str, Any], aliases: Mapping[int, int] | None = None
) -> dict[int | None, Mapping[str, Any]]:
    return {_canonical_id(p.get("playerId"), aliases): p for p in _frame_players(frame)}


def _read_position(obj: Mapping[str, Any] | None) -> tuple[XY | None, bool]:
    """Return ``(position in metres, measured)``; unusable coordinates are ``None``."""
    xyz = (obj or {}).get("xyz")
    if not xyz or len(xyz) < 2:
        return None, False
    if any(v is None or not math.isfinite(v) for v in xyz[:2]):
        return None, False
    return skillcorner_ft_to_fiba_m(xyz[0], xyz[1]), normalize_is_detected(
        obj.get("isDetected")
    )


# --- Schema inspection -------------------------------------------------------


@dataclass(frozen=True)
class DetectionStats:
    measured_count: int
    extrapolated_count: int
    measured_ratio: float | None
    extrapolated_ratio: float | None
    measured_pred_error_mean_ft: float | None
    extrapolated_pred_error_mean_ft: float | None


@dataclass(frozen=True)
class SchemaInspectionReport:
    total_frames: int
    dead_time_frames: int
    players: DetectionStats
    ball: DetectionStats
    live_frames_without_ball: int
    live_frames_without_ten_players: int
    event_table_counts: dict[str, int]
    passer_equals_receiver: int
    intercepted_to_receiver_id_populated: int
    warnings: tuple[str, ...]


class _DetectionTally:
    def __init__(self) -> None:
        self.counts = {True: 0, False: 0}
        self.errors: dict[bool, list[float]] = {True: [], False: []}

    def add(self, obj: Mapping[str, Any]) -> None:
        xy, measured = _read_position(obj)
        if xy is None:
            return
        self.counts[measured] += 1
        error = obj.get("predError")
        if error is not None and math.isfinite(error):
            self.errors[measured].append(error)

    def stats(self) -> DetectionStats:
        total = sum(self.counts.values())

        def ratio(measured: bool) -> float | None:
            return self.counts[measured] / total if total else None

        def mean(measured: bool) -> float | None:
            errors = self.errors[measured]
            return math.fsum(errors) / len(errors) if errors else None

        return DetectionStats(
            measured_count=self.counts[True],
            extrapolated_count=self.counts[False],
            measured_ratio=ratio(True),
            extrapolated_ratio=ratio(False),
            measured_pred_error_mean_ft=mean(True),
            extrapolated_pred_error_mean_ft=mean(False),
        )


def inspect_skillcorner_schema(
    tracking_frames: Iterable[Mapping[str, Any]],
    dynamic_events: Mapping[str, Any],
    game_data: Mapping[str, Any] | None = None,
) -> SchemaInspectionReport:
    """Summarize one game's data quality before anything is derived from it."""
    players, ball = _DetectionTally(), _DetectionTally()
    total = dead = without_ball = without_ten = 0
    tracked_ids: set[int | None] = set()

    for frame in tracking_frames:
        total += 1
        frame_players = _frame_players(frame)
        frame_ball = frame.get("ball") or {}
        if not frame_players and not frame_ball:
            dead += 1
            continue
        for player in frame_players:
            players.add(player)
            tracked_ids.add(_canonical_id(player.get("playerId"), None))
        ball.add(frame_ball)
        without_ball += _read_position(frame_ball)[0] is None
        without_ten += len(frame_players) != 10

    passes = dynamic_events.get("passes") or []
    self_passes = sum(
        p.get("passerId") is not None and p.get("passerId") == p.get("receiverId")
        for p in passes
    )
    intercepted = sum(p.get("toReceiverId") is not None for p in passes)

    warnings = [
        f"event table '{table}' is missing"
        for table in _EVENT_TABLES
        if table not in dynamic_events
    ]
    if not total:
        warnings.append("no tracking frames")
    if without_ten:
        warnings.append(f"{without_ten} live frames do not have exactly 10 players")
    if without_ball:
        warnings.append(f"{without_ball} live frames have no ball position")
    if self_passes:
        warnings.append(
            f"{self_passes} passes have passerId == receiverId; "
            "rejected as pass-target labels"
        )
    if intercepted:
        warnings.append(
            f"{intercepted} passes populate toReceiverId, which is the intercepting "
            "defender and never a pass-target label"
        )
    if game_data is not None:
        rostered = {
            _canonical_id(player.get("playerId"), None)
            for side in ("homeTeam", "awayTeam")
            for player in (game_data.get(side) or {}).get("players") or []
        }
        unknown = tracked_ids - rostered
        if unknown:
            warnings.append(f"{len(unknown)} tracked player ids are not in game_data")

    return SchemaInspectionReport(
        total_frames=total,
        dead_time_frames=dead,
        players=players.stats(),
        ball=ball.stats(),
        live_frames_without_ball=without_ball,
        live_frames_without_ten_players=without_ten,
        event_table_counts={
            table: len(dynamic_events.get(table) or []) for table in _EVENT_TABLES
        },
        passer_equals_receiver=self_passes,
        intercepted_to_receiver_id_populated=intercepted,
        warnings=tuple(warnings),
    )


# --- Action windows ----------------------------------------------------------


@dataclass(frozen=True)
class ActionWindow:
    """One action as 16 samples at 5 Hz: 11 history (2 s) then 5 future (1 s).

    Per-player rows are ordered ``player_ids`` = 5 attackers then 5 defenders.
    The masks describe the source data, so an extrapolated position is flagged
    even when ``include_extrapolated=False`` leaves its coordinate ``None``.
    """

    game_id: int
    split: Split
    action: Action
    event_id: str | None
    chance_id: str
    period: int
    event_frame: int
    anchor_frame: int
    frame_indices: tuple[int, ...]
    attack_ids: tuple[int, ...]
    defense_ids: tuple[int, ...]
    actor_player_id: int
    target_player_id: int | None
    positions_m: tuple[tuple[XY | None, ...], ...]
    measured_mask: tuple[tuple[bool, ...], ...]
    extrapolated_mask: tuple[tuple[bool, ...], ...]
    ball_xy_m: tuple[XY | None, ...]
    ball_measured_mask: tuple[bool, ...]
    ball_extrapolated_mask: tuple[bool, ...]
    history_dribble_count: int | None  # None when the dribbles table is absent

    @property
    def player_ids(self) -> tuple[int, ...]:
        return self.attack_ids + self.defense_ids

    @property
    def has_missing_players(self) -> bool:
        """Any player coordinate is ``None``, including withheld extrapolations."""
        return any(xy is None for row in self.positions_m for xy in row)

    @property
    def has_extrapolated_positions(self) -> bool:
        """Any source player position is extrapolated, even if withheld."""
        return any(flag for row in self.extrapolated_mask for flag in row)

    @property
    def has_missing_ball(self) -> bool:
        return any(xy is None for xy in self.ball_xy_m)


@dataclass(frozen=True)
class _Candidate:
    action: Action
    event: Mapping[str, Any]
    chance_id: str
    period: int
    event_frame: int
    anchor: int
    attack_ids: tuple[int, ...]
    defense_ids: tuple[int, ...]
    actor_id: int

    @property
    def frame_indices(self) -> tuple[int, ...]:
        return tuple(self.anchor + o for o in HISTORY_OFFSETS + FUTURE_OFFSETS)


def _chance_roster(
    chance: Mapping[str, Any], aliases: Mapping[int, int] | None
) -> tuple[tuple[int, ...], tuple[int, ...]] | None:
    """Return (attack, defense) ids, or ``None`` unless it is ten distinct players."""
    sides = []
    for key in ("offPlayerIds", "defPlayerIds"):
        ids = [_canonical_id(value, aliases) for value in chance.get(key) or []]
        if len(ids) != 5 or None in ids:
            return None
        sides.append(tuple(sorted(ids, key=str)))  # same order as world_model.py
    attack, defense = sides
    return (attack, defense) if len({*attack, *defense}) == 10 else None


def _pass_target(
    event: Mapping[str, Any],
    attack_ids: Sequence[int],
    aliases: Mapping[int, int] | None,
) -> int | None:
    """Return the teammate who received the pass, or ``None`` if unknown.

    ``toReceiverId`` is the intercepting defender, so it is never consulted.
    """
    if not event.get("complete") or event.get("turnover"):
        return None
    receiver = _canonical_id(event.get("receiverId"), aliases)
    if receiver == _canonical_id(event.get("passerId"), aliases):
        return None
    return receiver if receiver in attack_ids else None


def _find_candidates(
    dynamic_events: Mapping[str, Any],
    aliases: Mapping[int, int] | None,
    anchor_offset_frames: int,
) -> list[_Candidate]:
    chances = {str(c.get("id")): c for c in dynamic_events.get("chances") or []}
    candidates = []
    for table, (action, actor_field) in _ACTION_TABLES.items():
        for event in dynamic_events.get(table) or []:
            chance_id = str(event.get("chanceId"))
            chance = chances.get(chance_id)
            event_frame = event.get("startFrame")
            if chance is None or chance.get("usable") is False or event_frame is None:
                continue
            roster = _chance_roster(chance, aliases)
            period = chance.get("period")
            if roster is None or period is None:
                continue
            if event.get("period", period) != period:
                continue
            anchor = event_frame + anchor_offset_frames
            # The roster only describes this chance, so history must not predate it.
            chance_start = chance.get("startFrame")
            if chance_start is not None and anchor + HISTORY_OFFSETS[0] < chance_start:
                continue
            actor_id = _canonical_id(event.get(actor_field), aliases)
            if actor_id not in roster[0]:
                continue
            candidates.append(
                _Candidate(
                    action=action,
                    event=event,
                    chance_id=chance_id,
                    period=period,
                    event_frame=event_frame,
                    anchor=anchor,
                    attack_ids=roster[0],
                    defense_ids=roster[1],
                    actor_id=actor_id,
                )
            )
    # Two actions at one anchor give the same input conflicting labels, so drop
    # both rather than pick one (same rule as world_model.py).
    anchors = Counter(c.anchor for c in candidates)
    return [c for c in candidates if anchors[c.anchor] == 1]


def extract_action_windows(
    game_id: int,
    tracking_frames: Iterable[Mapping[str, Any]],
    dynamic_events: Mapping[str, Any],
    *,
    include_extrapolated: bool = False,
    player_aliases: Mapping[int, int] | None = None,
    anchor_offset_frames: int = DEFAULT_ANCHOR_OFFSET_FRAMES,
) -> list[ActionWindow]:
    """Extract observed pass, drive and shot windows, ordered by anchor frame.

    The anchor is the event's ``startFrame`` E plus ``anchor_offset_frames``. By
    default history is ``[E-55 .. E-5]`` and the future is ``[E .. E+20]``, as in
    world_model.py, so the history never contains the release itself. Passing
    ``anchor_offset_frames=0`` is an experimental opt-in that puts the release frame
    in the history; its results are not comparable with the default windows.

    An event is skipped when its chance is unknown, flagged unusable, not 5v5 or
    starts inside the history, when the actor is not on offense, when another
    action shares the anchor, or when a sampled frame is absent or in another
    period. Missing players and balls are kept and flagged, never filled in.
    """
    split = get_match_split(game_id)
    candidates = _find_candidates(dynamic_events, player_aliases, anchor_offset_frames)
    wanted = {index for c in candidates for index in c.frame_indices}
    frames = {
        frame["frameIdx"]: frame
        for frame in tracking_frames
        if frame["frameIdx"] in wanted
    }

    dribbles = dynamic_events.get("dribbles")
    dribble_frames: dict[str, list[int]] = {}
    for dribble in dribbles or []:
        if dribble.get("frame") is not None:
            dribble_frames.setdefault(str(dribble.get("chanceId")), []).append(
                dribble["frame"]
            )

    windows = []
    for c in sorted(candidates, key=lambda item: item.anchor):
        samples = [frames.get(index) for index in c.frame_indices]
        if any(f is None or f.get("period") != c.period for f in samples):
            continue

        positions, measured, extrapolated = [], [], []
        ball_xy, ball_measured, ball_extrapolated = [], [], []
        for frame in samples:
            tracked = _players_by_id(frame, player_aliases)
            reads = [
                _read_position(tracked.get(player_id))
                for player_id in c.attack_ids + c.defense_ids
            ]
            positions.append(
                tuple(xy if ok or include_extrapolated else None for xy, ok in reads)
            )
            measured.append(tuple(ok for _, ok in reads))
            extrapolated.append(tuple(xy is not None and not ok for xy, ok in reads))

            xy, ok = _read_position(frame.get("ball"))
            ball_xy.append(xy if ok or include_extrapolated else None)
            ball_measured.append(ok)
            ball_extrapolated.append(xy is not None and not ok)

        event_id = c.event.get("id")
        windows.append(
            ActionWindow(
                game_id=game_id,
                split=split,
                action=c.action,
                event_id=None if event_id is None else str(event_id),
                chance_id=c.chance_id,
                period=c.period,
                event_frame=c.event_frame,
                anchor_frame=c.anchor,
                frame_indices=c.frame_indices,
                attack_ids=c.attack_ids,
                defense_ids=c.defense_ids,
                actor_player_id=c.actor_id,
                target_player_id=(
                    _pass_target(c.event, c.attack_ids, player_aliases)
                    if c.action == "pass"
                    else None
                ),
                positions_m=tuple(positions),
                measured_mask=tuple(measured),
                extrapolated_mask=tuple(extrapolated),
                ball_xy_m=tuple(ball_xy),
                ball_measured_mask=tuple(ball_measured),
                ball_extrapolated_mask=tuple(ball_extrapolated),
                history_dribble_count=(
                    None
                    if dribbles is None
                    else sum(
                        c.anchor + HISTORY_OFFSETS[0] <= index <= c.anchor
                        for index in dribble_frames.get(c.chance_id, [])
                    )
                ),
            )
        )
    return windows


# --- CourtLab Result conversion ----------------------------------------------


def _compute_metrics(points: Sequence[XY]) -> dict[str, float]:
    """Same formulas as ``app.worker._compute_metrics`` (parity is tested)."""
    attack, defense = points[:5], points[5:]
    attack_ys = [y for _, y in attack]
    defense_ys = [y for _, y in defense]
    nearest = [min(math.dist(a, d) for d in defense) for a in attack]
    return {
        "attack_width_m": round(max(attack_ys) - min(attack_ys), 3),
        "defense_width_m": round(max(defense_ys) - min(defense_ys), 3),
        "attack_mean_nearest_defender_m": round(sum(nearest) / len(nearest), 3),
    }


def _player_label(player_id: int, metadata: Mapping[str, Any] | None) -> str:
    """Build a label from game_data-style fields, falling back to the player id."""
    fields = metadata or {}
    parts = (fields.get(key) for key in ("jersey", "firstName", "lastName"))
    label = " ".join(str(part) for part in parts if part not in (None, ""))
    return (label or f"Player {player_id}")[:120]


def _convert_frame(
    frame: Mapping[str, Any],
    t_ms: int,
    roster: Sequence[int],
    include_extrapolated: bool,
) -> dict[str, Any]:
    tracked = _players_by_id(frame)
    reads = [_read_position(tracked.get(player_id)) for player_id in roster]
    points = [xy if ok or include_extrapolated else None for xy, ok in reads]

    issues = []
    if None in points:
        issues.append("missing_players")
    if include_extrapolated and any(xy is not None and not ok for xy, ok in reads):
        issues.append("quality_unreviewed")  # an extrapolated position was kept

    ball_xy, ball_ok = _read_position(frame.get("ball"))
    return {
        "t_ms": t_ms,
        "review_state": "review_required" if issues else "ready",
        "issues": issues,
        "positions": [
            {"player_id": f"sc-{player_id}", "xy_m": xy}
            for player_id, xy in zip(roster, points, strict=True)
        ],
        # ARCHITECTURE.md rule 2: frames that need review never carry metrics.
        "metrics": None if issues else _compute_metrics(points),
        "ball_xy_m": ball_xy if ball_ok else None,
    }


def convert_skillcorner_segment_to_result(
    game_id: int,
    tracking_frames: Iterable[Mapping[str, Any]],
    roster_attack: Sequence[int],
    roster_defense: Sequence[int],
    *,
    start_frame: int,
    end_frame: int,
    title: str,
    scene_title: str = "Observed possession",
    include_extrapolated: bool = False,
    player_metadata: Mapping[int, Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    """Convert ``[start_frame, end_frame)`` at 25 Hz into a CourtLab ``Result``.

    ``player_metadata`` maps player id to ``game_data`` player fields (``jersey``,
    ``firstName``, ``lastName``). A source frame that is absent becomes a frame of
    ``None`` positions. With ``include_extrapolated=True`` extrapolated positions
    are kept for inspection, but the frame needs review and its metrics are ``None``.
    """
    get_match_split(game_id)  # The ACB attribution must be true.
    roster = [*roster_attack, *roster_defense]
    if len(roster_attack) != 5 or len(roster_defense) != 5 or len(set(roster)) != 10:
        raise ValueError("roster must be 5 attackers and 5 defenders, all distinct")
    duration_ms = (end_frame - start_frame) * FRAME_MS
    if not 0 < duration_ms <= MAX_SEGMENT_MS:
        raise ValueError(f"segment must be within 1..{MAX_SEGMENT_MS} ms")

    indices = range(start_frame, end_frame, STEP_FRAMES)
    source = {
        frame["frameIdx"]: frame
        for frame in tracking_frames
        if frame["frameIdx"] in indices
    }
    if not source:
        raise ValueError("no tracking frames inside the segment")
    if len({frame.get("period") for frame in source.values()}) != 1:
        raise ValueError("segment must not cross a period boundary")

    frames = [
        _convert_frame(source.get(index, {}), t_ms, roster, include_extrapolated)
        for t_ms, index in zip(
            range(0, duration_ms, INTERVAL_MS), indices, strict=True
        )
    ]
    issues = sorted({issue for frame in frames for issue in frame["issues"]})
    ball_measured = any(frame["ball_xy_m"] is not None for frame in frames)
    metadata = player_metadata or {}
    job_id = f"skillcorner-{game_id}-{start_frame}-{end_frame}"

    result = {
        "schema_version": 1,
        "job_id": job_id,
        "data_source": "open_dataset_demo",
        "clip": {
            "id": f"clip-{job_id}",
            "title": title,
            "duration_ms": duration_ms,
            "playback_url": None,
        },
        "sampling": {
            "interval_ms": INTERVAL_MS,
            "court": {
                "length_m": 28,
                "width_m": 15,
                "origin": "center",
                "x_axis": "length",
                "y_axis": "width",
            },
        },
        "players": [
            {
                "id": f"sc-{player_id}",
                "label": _player_label(player_id, metadata.get(player_id)),
                "role": "attack" if i < 5 else "defense",
            }
            for i, player_id in enumerate(roster)
        ],
        "scenes": [
            {
                "id": "scene-01",
                "title": scene_title,
                "start_ms": 0,
                "end_ms": duration_ms,
                "review_state": "review_required" if issues else "ready",
                "issues": issues,
                "frames": frames,
                "prediction": None,
            }
        ],
        "pipeline_meta": {
            "baseline_version": f"skillcorner-acb-{SKILLCORNER_PINNED_REV[:12]}",
            "post_link_applied": False,
            "ball_status": "verified" if ball_measured else "unverified_hidden",
            "source_attribution": _ATTRIBUTION,
            "caveat": _CAVEAT
            + (
                _CAVEAT_EXTRAPOLATED if "quality_unreviewed" in issues else ""
            ),
        },
    }
    return Result.model_validate(result).model_dump(mode="json")
