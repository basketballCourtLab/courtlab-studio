"""Action-conditioned What-if model interface, baselines and evaluation harness.

Standard library plus the sibling schema types only: nothing here trains a model,
downloads data or needs a deep learning runtime. Players are always indexed 0..9,
attackers first. Errors are only ever measured for the action that was actually
observed; a counterfactual action has no ground truth and is never scored.
"""

from __future__ import annotations

import json
import math
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from itertools import permutations
from pathlib import Path
from typing import Any, Literal, Protocol, get_args

from .datasets.skillcorner_acb import (
    COURT_HALF_LENGTH_M,
    COURT_HALF_WIDTH_M,
    FUTURE_OFFSETS,
    HISTORY_OFFSETS,
    INTERVAL_MS,
    XY,
    ActionWindow,
)
from .schemas import PredictionAction, PredictionSource

HISTORY_FRAMES = len(HISTORY_OFFSETS)
FUTURE_STEPS = len(FUTURE_OFFSETS)
PLAYERS = 10
STEP_S = INTERVAL_MS / 1000
ACTIONS: tuple[PredictionAction, ...] = get_args(PredictionAction)
HOOP_X_M = 12.425
DATA_QUALITY_SLICES = (
    "complete_measured",
    "has_extrapolated",
    "has_extrapolated_ball",
    "has_missing_players",
    "missing_ball",
)


# --- Model input and output ----------------------------------------------------


def _check_attacker(name: str, index: int | None) -> None:
    if index is not None and index not in range(5):
        raise ValueError(f"{name} must be an attacker index 0..4, got {index}")


def _check_grid(name: str, rows: Sequence[Sequence[Any]], length: int) -> None:
    if len(rows) != length or any(len(row) != PLAYERS for row in rows):
        raise ValueError(f"{name} must be {length} frames x {PLAYERS} players")


@dataclass(frozen=True)
class WhatIfInput:
    """Everything a predictor may see: history up to and including the anchor."""

    history_positions_m: tuple[tuple[XY | None, ...], ...]
    history_ball_xy_m: tuple[XY | None, ...]
    action: PredictionAction
    actor_index: int | None = None  # None: the attacker nearest the ball
    target_index: int | None = None  # Conditions passes only
    hoop_xy_m: XY | None = None  # None: the rim on the attackers' side of the court
    measured_mask: tuple[tuple[bool, ...], ...] | None = None
    extrapolated_mask: tuple[tuple[bool, ...], ...] | None = None
    window_id: str | None = None
    game_state: Mapping[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        _check_grid("history_positions_m", self.history_positions_m, HISTORY_FRAMES)
        if len(self.history_ball_xy_m) != HISTORY_FRAMES:
            raise ValueError(f"history_ball_xy_m must have {HISTORY_FRAMES} frames")
        for name in ("measured_mask", "extrapolated_mask"):
            mask = getattr(self, name)
            if mask is not None:
                _check_grid(name, mask, HISTORY_FRAMES)
        if self.action not in ACTIONS:
            raise ValueError(f"unknown action {self.action!r}")
        _check_attacker("actor_index", self.actor_index)
        _check_attacker("target_index", self.target_index)


@dataclass(frozen=True, kw_only=True)
class WhatIfOutput:
    """Positions at +0.2s..+1.0s. Construction rejects what the API could not serve."""

    action: PredictionAction
    positions_m: tuple[tuple[XY, ...], ...]
    ball_positions_m: tuple[XY | None, ...] | None = None
    target_index: int | None = None
    prediction_source: PredictionSource
    model_version: str
    supports_pass_target_conditioning: bool = False

    def __post_init__(self) -> None:
        if self.action not in ACTIONS:
            raise ValueError(f"unknown action {self.action!r}")
        if self.prediction_source not in get_args(PredictionSource):
            raise ValueError(f"unknown prediction_source {self.prediction_source!r}")
        if not self.model_version:
            raise ValueError("model_version must not be empty")
        _check_attacker("target_index", self.target_index)
        if self.target_index is not None and self.action != "pass":
            raise ValueError("target_index applies to passes only")
        _check_grid("positions_m", self.positions_m, FUTURE_STEPS)
        points: list[XY | None] = [xy for row in self.positions_m for xy in row]
        if None in points:
            raise ValueError("positions_m must not contain missing players")
        if self.ball_positions_m is not None:
            if len(self.ball_positions_m) != FUTURE_STEPS:
                raise ValueError(f"ball_positions_m must have {FUTURE_STEPS} steps")
            points.extend(self.ball_positions_m)
        # NaN fails these comparisons too.
        if not all(
            abs(xy[0]) <= COURT_HALF_LENGTH_M and abs(xy[1]) <= COURT_HALF_WIDTH_M
            for xy in points
            if xy is not None
        ):
            raise ValueError("predicted coordinates must be finite and on the court")


def whatif_input_from_action_window(window: ActionWindow) -> WhatIfInput:
    """Build the model input for a window, without its observed future positions.

    The action, actor and pass receiver are event labels used as conditioning, so
    pass errors are conditional on knowing the receiver whenever it is labelled.
    """
    attack = window.attack_ids
    target = window.target_player_id
    return WhatIfInput(
        history_positions_m=window.positions_m[:HISTORY_FRAMES],
        history_ball_xy_m=window.ball_xy_m[:HISTORY_FRAMES],
        action=window.action,
        actor_index=attack.index(window.actor_player_id),
        target_index=attack.index(target) if target in attack else None,
        measured_mask=window.measured_mask[:HISTORY_FRAMES],
        extrapolated_mask=window.extrapolated_mask[:HISTORY_FRAMES],
        window_id=f"{window.game_id}/{window.chance_id}/{window.anchor_frame}",
        game_state={"period": window.period, "split": window.split},
    )


class WhatIfPredictor(Protocol):
    @property
    def name(self) -> str: ...

    @property
    def prediction_source(self) -> PredictionSource: ...

    @property
    def model_version(self) -> str: ...

    def predict(self, inp: WhatIfInput) -> WhatIfOutput: ...


# --- Geometry ------------------------------------------------------------------


def _clamp(p: XY, max_x: float, max_y: float) -> XY:
    return min(max(p[0], -max_x), max_x), min(max(p[1], -max_y), max_y)


def _clamp_fiba(p: XY) -> XY:
    return _clamp(p, COURT_HALF_LENGTH_M, COURT_HALF_WIDTH_M)


def _clamp_rollout(p: XY) -> XY:
    return _clamp(p, 13.6, 7.1)


def _toward(a: XY, b: XY, metres: float) -> XY:
    """The point ``metres`` from a in the direction of b (negative: away from b)."""
    return _lerp(a, b, metres / (math.dist(a, b) or 1.0))


def _lerp(a: XY, b: XY, k: float) -> XY:
    return a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k


def _cap(v: XY, limit: float) -> XY:
    n = math.hypot(*v)
    return v if n <= limit else (v[0] * limit / n, v[1] * limit / n)


def _require_anchor(inp: WhatIfInput) -> list[XY]:
    anchor = [xy for xy in inp.history_positions_m[-1] if xy is not None]
    if len(anchor) != PLAYERS:
        raise ValueError("every player needs a position at the anchor frame")
    return anchor


def _velocities(inp: WhatIfInput, max_speed: float) -> list[XY]:
    """Anchor minus the previous valid frame, or zero for a player without one."""
    out: list[XY] = []
    for now, *earlier in zip(*reversed(inp.history_positions_m), strict=True):
        previous = next(
            ((n, xy) for n, xy in enumerate(earlier, start=1) if xy is not None), None
        )
        if now is None or previous is None:
            out.append((0.0, 0.0))
            continue
        steps, xy = previous
        dt = steps * STEP_S
        out.append(_cap(((now[0] - xy[0]) / dt, (now[1] - xy[1]) / dt), max_speed))
    return out


# --- Baselines -----------------------------------------------------------------


class ConstantVelocityBaseline:
    """Everyone keeps their anchor velocity. Ignores the action by design."""

    name = "constant_velocity"
    prediction_source: PredictionSource = "rule_based_rollout"
    model_version = "baseline-constant-velocity-v1"
    max_speed_mps = 6.5

    def predict(self, inp: WhatIfInput) -> WhatIfOutput:
        """Raise ``ValueError`` if a player has no position at the anchor."""
        anchor = _require_anchor(inp)
        velocity = _velocities(inp, self.max_speed_mps)
        times = [n * STEP_S for n in range(1, FUTURE_STEPS + 1)]

        def extend(p: XY, v: XY, t: float) -> XY:
            return _clamp_fiba((p[0] + v[0] * t, p[1] + v[1] * t))

        before, ball = inp.history_ball_xy_m[-2:]
        ball_path = None
        if before is not None and ball is not None:
            # Not capped: a ball in flight is faster than any player.
            v = (ball[0] - before[0]) / STEP_S, (ball[1] - before[1]) / STEP_S
            ball_path = tuple(extend(ball, v, t) for t in times)
        return WhatIfOutput(
            action=inp.action,
            positions_m=tuple(
                tuple(extend(p, v, t) for p, v in zip(anchor, velocity, strict=True))
                for t in times
            ),
            ball_positions_m=ball_path,
            prediction_source=self.prediction_source,
            model_version=self.model_version,
        )


class RuleBasedWhatIfBaseline:
    """The demo's steering rollout, with optional explicit actor and pass target.

    Third copy of the rules in ``scripts/build_nba_demos.py`` (``WhatIf``) and
    ``frontend/src/lib/whatifRollout.ts``; a test checks it against stored demo paths.
    """

    name = "rule_based_whatif"
    prediction_source: PredictionSource = "rule_based_rollout"
    model_version = "playif-whatif-demo-v1"

    def predict(self, inp: WhatIfInput) -> WhatIfOutput:
        """Raise ``ValueError`` if a player has no position at the anchor."""
        rollout = _Rollout(inp)
        steps = rollout.run(inp.action)
        return WhatIfOutput(
            action=inp.action,
            positions_m=steps,
            ball_positions_m=rollout.ball_path(inp.action, steps),
            target_index=rollout.target if inp.action == "pass" else None,
            prediction_source=self.prediction_source,
            model_version=self.model_version,
            supports_pass_target_conditioning=True,
        )


_Goals = dict[int, tuple[XY, float]]  # player -> (goal, top speed)


class _Rollout:
    """Roles at the anchor frame, and each player's goal per action."""

    SUBSTEPS = 10  # integration steps per STEP_S
    MAX_ACCEL = 9.0  # m/s^2

    def __init__(self, inp: WhatIfInput) -> None:
        self.start = start = _require_anchor(inp)
        self.velocity = _velocities(inp, 6.0)
        self.ball = inp.history_ball_xy_m[-1]
        self.hoop = hoop = inp.hoop_xy_m or (
            math.copysign(HOOP_X_M, sum(p[0] for p in start[:5])),
            0.0,
        )
        if inp.actor_index is not None:
            self.actor = inp.actor_index
        elif self.ball is not None:
            ball = self.ball
            self.actor = min(range(5), key=lambda i: math.dist(start[i], ball))
        else:
            raise ValueError("actor_index is required when the anchor ball is missing")

        # One-to-one matchups with the smallest total distance: guard[attacker].
        pairs = min(
            permutations(range(5, 10)),
            key=lambda perm: sum(
                math.dist(start[i], start[d]) for i, d in enumerate(perm)
            ),
        )
        self.guard = dict(enumerate(pairs))
        self.others = sorted(
            (i for i in range(5) if i != self.actor),
            key=lambda i: math.dist(start[i], hoop),
        )  # off-ball attackers, nearest the rim first
        # Only a pass has a target; ignore one left over from another action.
        target = inp.target_index if inp.action == "pass" else None
        if target == self.actor:
            raise ValueError("the pass target must not be the actor")
        self.target = self._most_open() if target is None else target

    def _most_open(self) -> int:
        """Most open perimeter teammate, with a bonus for the weak side."""
        start = self.start

        def value(i: int) -> float:
            openness = min(math.dist(start[i], d) for d in start[5:])
            weak_side = start[i][1] * start[self.actor][1] < 0
            return openness + 1.5 * weak_side

        perimeter = [i for i in self.others if math.dist(start[i], self.hoop) > 4.0]
        return max(perimeter or self.others, key=value)

    def _space_out(self, i: int, metres: float) -> XY:
        """Slide toward the near sideline while easing off the rim."""
        x, y = self.start[i]
        return _clamp_rollout(
            (
                x - math.copysign(0.3 * metres, self.hoop[0]),
                y + math.copysign(1.0, y) * metres,
            )
        )

    def _pass(self, now: Sequence[XY]) -> _Goals:
        actor, target, hoop = self.actor, self.target, self.hoop
        side = math.copysign(1.0, self.start[target][1])
        out: _Goals = {actor: (_toward(self.start[actor], hoop, -0.5), 2.5)}
        for i in self.others:
            out[i] = (self._space_out(i, 0.9 if i == target else 1.8), 4.0)
        for i, d in self.guard.items():
            if i == target:  # hard closeout
                out[d] = (_toward(now[target], hoop, 0.9), 6.2)
            else:  # shift with the ball, sagging off the man
                sag = _lerp(self.start[i], hoop, 0.3)
                out[d] = ((sag[0], sag[1] + 1.2 * side), 4.0)
        return out

    def _drive(self, now: Sequence[XY]) -> _Goals:
        actor, hoop, start = self.actor, self.hoop, self.start
        out: _Goals = {actor: (_toward(hoop, now[actor], 0.6), 6.2)}
        for i in self.others:
            out[i] = (self._space_out(i, 0.8), 3.0)
        on_ball = self.guard[actor]
        out[on_ball] = (_toward(now[actor], hoop, 0.9), 5.6)
        helpers = [d for d in self.guard.values() if d != on_ball]
        rim = min(helpers, key=lambda d: math.dist(start[d], hoop))
        out[rim] = (_toward(hoop, now[actor], 1.3), 5.0)
        helpers.remove(rim)
        lane = _lerp(start[actor], hoop, 0.6)
        nearest = min(helpers, key=lambda d: math.dist(start[d], lane))
        out[nearest] = (lane, 5.0)
        helpers.remove(nearest)
        for d in helpers:  # sink toward the paint, leaving the shooters
            out[d] = (_lerp(start[d], _toward(hoop, (0.0, 0.0), 2.5), 0.4), 4.0)
        return out

    def _shot(self, now: Sequence[XY]) -> _Goals:
        actor, hoop = self.actor, self.hoop
        vx, vy = self.velocity[actor]
        x, y = self.start[actor]
        out: _Goals = {actor: (_clamp_rollout((x + 0.15 * vx, y + 0.15 * vy)), 2.0)}
        crash, back = self.others[:2], self.others[2:]
        for i in crash:
            out[i] = (_toward(hoop, self.start[i], 1.6), 5.0)
        for i in back:
            bx, by = self.start[i]
            out[i] = ((bx - math.copysign(4.0, hoop[0]), by * 0.7), 5.0)
        for i, d in self.guard.items():
            if i == actor:
                out[d] = (_toward(now[actor], hoop, 0.6), 6.2)
            else:  # get inside position between the man and the rim
                out[d] = (_toward(hoop, self.start[i], 2.3 if i in crash else 2.6), 4.5)
        return out

    def run(self, action: PredictionAction) -> tuple[tuple[XY, ...], ...]:
        goals_for: dict[PredictionAction, Callable[[Sequence[XY]], _Goals]] = {
            "pass": self._pass,
            "drive": self._drive,
            "shot": self._shot,
        }
        dt = STEP_S / self.SUBSTEPS
        now, velocity = list(self.start), list(self.velocity)
        steps = []
        for n in range(1, FUTURE_STEPS * self.SUBSTEPS + 1):
            goals = goals_for[action](now)
            following = []
            for i, p in enumerate(now):
                goal, speed = goals[i]
                want = _cap(((goal[0] - p[0]) / 0.35, (goal[1] - p[1]) / 0.35), speed)
                for j, q in enumerate(now):  # bodies do not overlap
                    gap = math.dist(p, q)
                    if j != i and 0 < gap < 0.8:
                        push = 6.0 * (1 - gap / 0.8) / gap
                        want = (
                            want[0] + (p[0] - q[0]) * push,
                            want[1] + (p[1] - q[1]) * push,
                        )
                want = _cap(want, 6.2)
                v = velocity[i]
                dv = _cap((want[0] - v[0], want[1] - v[1]), self.MAX_ACCEL * dt)
                velocity[i] = v = (v[0] + dv[0], v[1] + dv[1])
                following.append(_clamp_rollout((p[0] + v[0] * dt, p[1] + v[1] * dt)))
            now = following
            if n % self.SUBSTEPS == 0:
                steps.append(tuple((round(x, 2), round(y, 2)) for x, y in now))
        return tuple(steps)

    def ball_path(
        self, action: PredictionAction, steps: Sequence[Sequence[XY]]
    ) -> tuple[XY, ...] | None:
        """Same assumptions as ``assumedBallAt`` in ``frontend/src/lib/whatif.ts``."""
        if self.ball is None:
            return None
        ball, actor_start = self.ball, self.start[self.actor]
        hand = ball[0] - actor_start[0], ball[1] - actor_start[1]

        def in_hand(i: int, seconds: float) -> XY:
            track = [self.start[i], *(row[i] for row in steps)]
            at = min(seconds / STEP_S, FUTURE_STEPS)
            k = min(int(at), FUTURE_STEPS - 1)
            x, y = _lerp(track[k], track[k + 1], at - k)
            return x + hand[0], y + hand[1]

        def flight(to: XY, speed: float) -> float:
            return min(max(math.dist(ball, to) / speed, 0.3), 1.0)

        def at(seconds: float) -> XY:
            if action == "drive":
                return in_hand(self.actor, seconds)
            if action == "shot":
                lands = flight(self.hoop, 9.0)
                return _lerp(ball, self.hoop, min(seconds / lands, 1.0))
            lands = flight(self.start[self.target], 11.0)
            if seconds < lands:
                return _lerp(ball, in_hand(self.target, lands), seconds / lands)
            return in_hand(self.target, seconds)

        return tuple(_clamp_fiba(at(n * STEP_S)) for n in range(1, FUTURE_STEPS + 1))


# --- Validated model outputs ---------------------------------------------------


def _parse_validated_output(
    action: PredictionAction, entry: Mapping[str, Any]
) -> WhatIfOutput:
    def point(xy: Sequence[float]) -> XY:
        x, y = xy
        return float(x), float(y)

    ball = entry.get("ball_positions_m")
    target = entry.get("target_index")
    return WhatIfOutput(
        action=action,
        positions_m=tuple(
            tuple(point(xy) for xy in row) for row in entry["positions_m"]
        ),
        ball_positions_m=(
            None
            if ball is None
            else tuple(None if xy is None else point(xy) for xy in ball)
        ),
        target_index=target,
        prediction_source="validated_model",
        model_version=entry["model_version"],
        supports_pass_target_conditioning=target is not None,
    )


class PrecomputedValidatedModelPredictor:
    """Serve stored outputs of an already validated model; never trains or infers.

    ``outputs`` is a mapping, or the path of a JSON file holding one, of
    ``window_id -> action -> {positions_m, model_version, ball_positions_m?,
    target_index?}``. Supplying it asserts that the model behind it was validated:
    this class checks the shape and bounds of outputs, not their accuracy.
    """

    name = "precomputed_validated_model"
    prediction_source: PredictionSource = "validated_model"

    def __init__(
        self,
        outputs: Mapping[str, Mapping[str, Mapping[str, Any]]] | str | Path,
        fallback: WhatIfPredictor | None = None,
    ) -> None:
        if fallback and fallback.prediction_source != "rule_based_rollout":
            raise ValueError("fallback must be a rule_based_rollout predictor")
        if isinstance(outputs, str | Path):
            outputs = json.loads(Path(outputs).read_text(encoding="utf-8"))
        self.fallback = fallback
        self._outputs: dict[tuple[str, str], WhatIfOutput] = {}
        for window_id, by_action in outputs.items():
            for action, entry in by_action.items():
                try:
                    parsed = _parse_validated_output(action, entry)
                except (KeyError, TypeError, ValueError) as error:
                    raise ValueError(
                        f"invalid output for {window_id!r} {action!r}: {error!r}"
                    ) from error
                self._outputs[window_id, action] = parsed
        versions = {output.model_version for output in self._outputs.values()}
        self.model_version = "+".join(sorted(versions)) or "none"

    def predict(self, inp: WhatIfInput) -> WhatIfOutput:
        """Raise ``LookupError`` if nothing stored matches and there is no fallback."""
        stored = (
            None
            if inp.window_id is None
            else self._outputs.get((inp.window_id, inp.action))
        )
        # A pass must match on the receiver exactly, including "no receiver given":
        # conditioned and unconditioned outputs answer different questions.
        if stored is not None and (
            inp.action != "pass" or stored.target_index == inp.target_index
        ):
            return stored
        if self.fallback is None:
            raise LookupError(
                f"no validated output for {inp.window_id!r} {inp.action!r}"
                f" (target {inp.target_index})"
            )
        return self.fallback.predict(inp)


# --- Evaluation on observed actions --------------------------------------------


@dataclass(frozen=True)
class SliceMetrics:
    """Errors pooled over player-steps (or ball steps). None: nothing to average."""

    sample_count: int  # windows predicted, excluding skipped ones
    evaluated_player_steps: int
    ade_m: float | None
    fde_m: float | None  # at +1.0s
    ball_sample_count: int  # windows with at least one comparable ball step
    ball_ade_m: float | None
    ball_fde_m: float | None
    skipped_missing_anchor: int


@dataclass(frozen=True)
class ModelEvaluationReport:
    predictor_name: str
    model_version: str  # "+"-joined when the outputs came from several models
    prediction_source: PredictionSource  # validated_model only if every output was
    overall: SliceMetrics
    by_action: dict[PredictionAction, SliceMetrics]
    by_data_quality: dict[str, SliceMetrics]  # slices may overlap
    evaluated_on_observed_actions_only: Literal[True] = True


@dataclass(frozen=True)
class _WindowErrors:
    """Errors in metres per future step. ``None`` in place of this means skipped."""

    players: tuple[tuple[float, ...], ...]
    ball: tuple[tuple[float, ...], ...]


def _step_errors(
    predicted: Sequence[XY | None], observed: Sequence[XY | None]
) -> tuple[float, ...]:
    return tuple(
        math.dist(p, o)
        for p, o in zip(predicted, observed, strict=True)
        if p is not None and o is not None
    )


def _measured_only(
    observed: Sequence[XY | None], measured: Sequence[bool]
) -> tuple[XY | None, ...]:
    return tuple(
        xy if ok else None for xy, ok in zip(observed, measured, strict=True)
    )


def _window_errors(window: ActionWindow, output: WhatIfOutput) -> _WindowErrors:
    """Compare with measured positions only: an extrapolation is not ground truth."""
    future = [
        _measured_only(row, mask)
        for row, mask in zip(
            window.positions_m[HISTORY_FRAMES:],
            window.measured_mask[HISTORY_FRAMES:],
            strict=True,
        )
    ]
    ball_future = _measured_only(
        window.ball_xy_m[HISTORY_FRAMES:], window.ball_measured_mask[HISTORY_FRAMES:]
    )
    ball = output.ball_positions_m or (None,) * FUTURE_STEPS
    return _WindowErrors(
        players=tuple(
            _step_errors(p, o) for p, o in zip(output.positions_m, future, strict=True)
        ),
        ball=tuple(
            _step_errors([p], [o]) for p, o in zip(ball, ball_future, strict=True)
        ),
    )


def _mean(values: Iterable[float]) -> float | None:
    values = list(values)
    return math.fsum(values) / len(values) if values else None


def _summarize(results: Sequence[_WindowErrors | None]) -> SliceMetrics:
    scored = [r for r in results if r is not None]
    player_errors = [e for r in scored for step in r.players for e in step]
    return SliceMetrics(
        sample_count=len(scored),
        evaluated_player_steps=len(player_errors),
        ade_m=_mean(player_errors),
        fde_m=_mean(e for r in scored for e in r.players[-1]),
        ball_sample_count=sum(any(r.ball) for r in scored),
        ball_ade_m=_mean(e for r in scored for step in r.ball for e in step),
        ball_fde_m=_mean(e for r in scored for e in r.ball[-1]),
        skipped_missing_anchor=len(results) - len(scored),
    )


def _quality_slices(window: ActionWindow) -> set[str]:
    """``complete_measured`` and ``has_extrapolated`` describe the players only."""
    missing = window.has_missing_players
    extrapolated = window.has_extrapolated_positions
    flags = {
        "complete_measured": not missing and not extrapolated,
        "has_extrapolated": extrapolated,
        "has_extrapolated_ball": any(window.ball_extrapolated_mask),
        "has_missing_players": missing,
        "missing_ball": window.has_missing_ball,
    }
    return {name for name, flag in flags.items() if flag}


def evaluate_observed_actions(
    windows: Sequence[ActionWindow], predictor: WhatIfPredictor
) -> ModelEvaluationReport:
    """Score ``predictor`` against the future that followed each observed action.

    A window with any player missing at the anchor is skipped and counted, for
    every predictor alike, so reports on the same windows stay comparable. Missing
    and extrapolated future positions, ball included, are left out of the averages.
    """
    results: list[_WindowErrors | None] = []
    sources: set[PredictionSource] = set()
    versions: set[str] = set()
    for window in windows:
        if None in window.positions_m[HISTORY_FRAMES - 1]:
            results.append(None)
            continue
        output = predictor.predict(whatif_input_from_action_window(window))
        if output.action != window.action:
            raise ValueError(f"{predictor.name} answered for a different action")
        sources.add(output.prediction_source)
        versions.add(output.model_version)
        results.append(_window_errors(window, output))

    qualities = [_quality_slices(window) for window in windows]
    source = predictor.prediction_source
    if sources:
        # One fallback output is enough to disqualify the "validated_model" label.
        source = (
            "validated_model"
            if sources == {"validated_model"}
            else "rule_based_rollout"
        )
    return ModelEvaluationReport(
        predictor_name=predictor.name,
        model_version="+".join(sorted(versions)) or predictor.model_version,
        prediction_source=source,
        overall=_summarize(results),
        by_action={
            action: _summarize(
                [r for w, r in zip(windows, results, strict=True) if w.action == action]
            )
            for action in ACTIONS
        },
        by_data_quality={
            name: _summarize(
                [r for q, r in zip(qualities, results, strict=True) if name in q]
            )
            for name in DATA_QUALITY_SLICES
        },
    )


def compare_predictors(
    windows: Sequence[ActionWindow], predictors: Sequence[WhatIfPredictor]
) -> dict[str, ModelEvaluationReport]:
    """Evaluate every predictor on the same windows, keyed by predictor name."""
    names = [predictor.name for predictor in predictors]
    if len(set(names)) != len(names):
        raise ValueError("predictor names must be unique")
    return {p.name: evaluate_observed_actions(windows, p) for p in predictors}
