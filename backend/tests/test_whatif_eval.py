"""Offline tests for the What-if baselines and evaluation harness."""

from __future__ import annotations

import json
import math
from dataclasses import replace
from pathlib import Path

import pytest

from app import whatif_eval as we
from app.datasets.skillcorner_acb import ActionWindow

ATTACK = (11, 12, 13, 14, 15)
DEFENSE = (21, 22, 23, 24, 25)
START = (
    (4.0, 0.0), (6.0, 5.0), (6.0, -5.0), (11.0, 6.0), (10.0, -2.0),
    (5.5, 0.0), (7.5, 4.0), (7.5, -3.5), (11.5, 4.5), (11.0, -1.0),
)  # fmt: skip
VELOCITY = (1.0, -0.5)
DEMOS = Path(__file__).resolve().parents[2] / "data" / "demos"
ACTIONS = ("pass", "drive", "shot")


def make_window(
    action="drive",
    *,
    missing=(),
    extrapolated=(),
    no_ball=(),
    extrapolated_ball=(),
    **changes,
):
    """Everyone moves in a straight line, as with ``include_extrapolated=True``.

    ``missing`` and ``extrapolated`` hold (frame, player); the ball ones hold frames.
    """

    def at(p, n):
        t = (n - 10) * 0.2
        return p[0] + VELOCITY[0] * t, p[1] + VELOCITY[1] * t

    cells = [[(n, i) for i in range(10)] for n in range(16)]
    window = ActionWindow(
        game_id=114243,
        split="train",
        action=action,
        event_id="e1",
        chance_id="c1",
        period=2,
        event_frame=100,
        anchor_frame=100,
        frame_indices=tuple(range(50, 126, 5)),
        attack_ids=ATTACK,
        defense_ids=DEFENSE,
        actor_player_id=11,
        target_player_id=13 if action == "pass" else None,
        positions_m=tuple(
            tuple(None if c in missing else at(START[c[1]], c[0]) for c in row)
            for row in cells
        ),
        measured_mask=tuple(
            tuple(c not in missing and c not in extrapolated for c in row)
            for row in cells
        ),
        extrapolated_mask=tuple(tuple(c in extrapolated for c in r) for r in cells),
        ball_xy_m=tuple(None if n in no_ball else at((4.3, 0.2), n) for n in range(16)),
        ball_measured_mask=tuple(
            n not in no_ball and n not in extrapolated_ball for n in range(16)
        ),
        ball_extrapolated_mask=tuple(n in extrapolated_ball for n in range(16)),
        history_dribble_count=None,
    )
    return replace(window, **changes)


def make_input(action="drive", **changes):
    return replace(we.whatif_input_from_action_window(make_window(action)), **changes)


def stored_output(**extra):
    return {"positions_m": [[[1, 1]] * 10] * 5, "model_version": "model-v1", **extra}


WINDOW_ID = "114243/c1/100"


# --- Input mapping ---


def test_input_maps_indices_and_never_contains_the_future():
    window = make_window("pass", actor_player_id=12, target_player_id=15)
    inp = we.whatif_input_from_action_window(window)

    assert inp.history_positions_m == window.positions_m[:11]
    assert inp.history_ball_xy_m == window.ball_xy_m[:11]
    assert len(inp.measured_mask) == len(inp.extrapolated_mask) == 11
    assert (inp.actor_index, inp.target_index) == (1, 4)
    assert inp.window_id == WINDOW_ID
    assert inp.game_state == {"period": 2, "split": "train"}

    other_future = replace(
        window,
        positions_m=window.positions_m[:11] + (((0.0, 0.0),) * 10,) * 5,
        ball_xy_m=window.ball_xy_m[:11] + (None,) * 5,
        measured_mask=window.measured_mask[:11] + ((False,) * 10,) * 5,
        extrapolated_mask=window.extrapolated_mask[:11] + ((True,) * 10,) * 5,
    )
    assert we.whatif_input_from_action_window(other_future) == inp


def test_input_without_a_pass_target_and_invalid_inputs():
    assert make_input("drive").target_index is None
    for changes in (
        {"actor_index": 5},
        {"target_index": -1},
        {"action": "dunk"},
        {"history_ball_xy_m": ()},
        {"history_positions_m": make_window().positions_m},
    ):
        with pytest.raises(ValueError):
            make_input(**changes)


# --- Constant velocity ---


def test_constant_velocity_is_exact_on_linear_motion():
    report = we.evaluate_observed_actions([make_window()], we.ConstantVelocityBaseline())
    m = report.overall
    assert (m.sample_count, m.evaluated_player_steps, m.ball_sample_count) == (1, 50, 1)
    for error in (m.ade_m, m.fde_m, m.ball_ade_m, m.ball_fde_m):
        assert error == pytest.approx(0, abs=1e-9)


def test_constant_velocity_clamps_to_court_and_player_speed():
    def history(before, anchor):
        return (((0.0, 0.0),) * 10,) * 9 + ((before,) * 10, (anchor,) * 10)

    baseline = we.ConstantVelocityBaseline()
    inp = make_input(
        history_positions_m=history((12.8, 6.8), (13.8, 7.4)),
        history_ball_xy_m=(None,) * 9 + ((-12.0, -7.0), (-13.9, -7.4)),
    )
    out = baseline.predict(inp)
    assert out.positions_m[-1] == ((14.0, 7.5),) * 10
    assert out.ball_positions_m[-1] == (-14.0, -7.5)

    fast = baseline.predict(
        make_input(history_positions_m=history((-3.0, 0.0), (0.0, 0.0)))
    )
    assert fast.positions_m[-1][0] == pytest.approx((6.5, 0.0))


@pytest.mark.parametrize(
    "baseline", [we.ConstantVelocityBaseline(), we.RuleBasedWhatIfBaseline()]
)
def test_baselines_handle_missing_history(baseline):
    def predict(**kwargs):
        return baseline.predict(
            we.whatif_input_from_action_window(make_window(**kwargs))
        )

    # A gap is bridged with the right time step, so linear motion is unchanged.
    gap = predict(missing={(9, 0), (8, 0)})
    for got, want in zip(gap.positions_m, predict().positions_m, strict=True):
        assert got[0] == pytest.approx(want[0])
    only_anchor = predict(missing={(n, 0) for n in range(10)})
    if isinstance(baseline, we.ConstantVelocityBaseline):
        assert only_anchor.positions_m[-1][0] == START[0]
    assert predict(no_ball={10}).ball_positions_m is None
    with pytest.raises(ValueError, match="anchor"):
        predict(missing={(10, 0)})


# --- Rule-based rollout ---


@pytest.mark.parametrize("path", sorted(DEMOS.glob("*/result.json")), ids=str)
def test_rule_based_baseline_reproduces_stored_demo_paths(path):
    result = json.loads(path.read_text(encoding="utf-8"))
    frames = [f for scene in result["scenes"] for f in scene["frames"]]
    prediction = next(s["prediction"] for s in result["scenes"] if s["prediction"])
    assert prediction["model_version"] == we.RuleBasedWhatIfBaseline.model_version
    k = next(i for i, f in enumerate(frames) if f["t_ms"] == prediction["anchor_ms"])
    history = frames[k - 10 : k + 1]

    def points(frame):
        by_id = {p["player_id"]: tuple(p["xy_m"]) for p in frame["positions"]}
        return tuple(by_id[p["id"]] for p in result["players"])

    for stored in prediction["paths"]:
        out = we.RuleBasedWhatIfBaseline().predict(
            we.WhatIfInput(
                history_positions_m=tuple(points(f) for f in history),
                history_ball_xy_m=tuple(tuple(f["ball_xy_m"]) for f in history),
                action=stored["action"],
            )
        )
        for got, want in zip(out.positions_m, stored["positions_m"], strict=True):
            for p, q in zip(got, want, strict=True):
                assert p == pytest.approx(q, abs=0.011)


def test_demo_fixtures_exist():
    assert list(DEMOS.glob("*/result.json"))


def test_rule_based_actions_differ_and_emit_a_ball_path():
    outputs = {
        a: we.RuleBasedWhatIfBaseline().predict(make_input(a)) for a in ACTIONS
    }
    assert len({out.positions_m for out in outputs.values()}) == 3
    for action, out in outputs.items():
        assert out.action == action
        assert out.prediction_source == "rule_based_rollout"
        assert out.model_version == "playif-whatif-demo-v1"
        assert len(out.ball_positions_m) == 5
        assert all(abs(x) <= 14 and abs(y) <= 7.5 for x, y in out.ball_positions_m)

    hoop = (12.425, 0.0)
    drive, shot, passed = outputs["drive"], outputs["shot"], outputs["pass"]
    hand = (4.3 - START[0][0], 0.2 - START[0][1])
    for step, ball in zip(drive.positions_m, drive.ball_positions_m, strict=True):
        assert ball == pytest.approx((step[0][0] + hand[0], step[0][1] + hand[1]))
    assert math.dist(drive.positions_m[-1][0], hoop) < math.dist(START[0], hoop) - 2
    assert shot.ball_positions_m[-1] == pytest.approx(hoop)
    assert passed.target_index == 2
    assert math.dist(passed.ball_positions_m[-1], passed.positions_m[-1][2]) < 0.5


def test_rule_based_honors_the_pass_target():
    baseline = we.RuleBasedWhatIfBaseline()
    outputs = [baseline.predict(make_input("pass", target_index=i)) for i in (1, 2)]
    for i, out in zip((1, 2), outputs, strict=True):
        assert out.target_index == i
        assert out.supports_pass_target_conditioning
        ball = out.ball_positions_m[-1]
        nearest = min(range(5), key=lambda j: math.dist(ball, out.positions_m[-1][j]))
        assert nearest == i
    assert outputs[0].positions_m != outputs[1].positions_m

    default = baseline.predict(make_input("pass", target_index=None))
    assert default.target_index in {1, 2, 3, 4}
    with pytest.raises(ValueError, match="actor"):
        baseline.predict(make_input("pass", target_index=0))


def test_rule_based_infers_or_accepts_the_actor_and_hoop():
    baseline = we.RuleBasedWhatIfBaseline()
    explicit = baseline.predict(make_input("drive"))
    assert baseline.predict(make_input("drive", actor_index=None)) == explicit
    assert baseline.predict(make_input("drive", actor_index=1)) != explicit
    other_way = baseline.predict(make_input("shot", hoop_xy_m=(-12.425, 0.0)))
    assert other_way.ball_positions_m[-1][0] < 0
    with pytest.raises(ValueError, match="actor_index"):
        baseline.predict(make_input(actor_index=None, history_ball_xy_m=(None,) * 11))


# --- Validated outputs ---


def test_precomputed_predictor_reuses_outputs_and_labels_fallbacks(tmp_path):
    ball = [[1, 2], None, [1, 2], [1, 2], [1, 2]]
    outputs = {WINDOW_ID: {"pass": stored_output(target_index=2, ball_positions_m=ball)}}
    path = tmp_path / "outputs.json"
    path.write_text(json.dumps(outputs), encoding="utf-8")

    for source in (outputs, path, str(path)):
        predictor = we.PrecomputedValidatedModelPredictor(
            source, fallback=we.RuleBasedWhatIfBaseline()
        )
        out = predictor.predict(make_input("pass"))
        assert out.prediction_source == "validated_model"
        assert out.model_version == predictor.model_version == "model-v1"
        assert out.positions_m == (((1.0, 1.0),) * 10,) * 5
        assert out.ball_positions_m[1] is None
        assert out.target_index == 2

        for absent in (
            make_input("drive"),
            make_input("pass", window_id="other"),
            make_input("pass", window_id=None),
            make_input("pass", target_index=3),  # stored for another receiver
        ):
            fallback = predictor.predict(absent)
            assert fallback.prediction_source == "rule_based_rollout"
            assert fallback.model_version == "playif-whatif-demo-v1"

    with pytest.raises(LookupError):
        we.PrecomputedValidatedModelPredictor(outputs).predict(make_input("drive"))
    assert not hasattr(we.PrecomputedValidatedModelPredictor, "train")


@pytest.mark.parametrize(
    ("stored_target", "requested_target"),
    [(None, 2), (2, None)],
    ids=["conditioned-request", "unconditioned-request"],
)
def test_precomputed_pass_must_match_the_target_exactly(
    stored_target, requested_target
):
    outputs = {WINDOW_ID: {"pass": stored_output(target_index=stored_target)}}
    strict = we.PrecomputedValidatedModelPredictor(outputs)
    mismatch = make_input("pass", target_index=requested_target)
    with pytest.raises(LookupError):
        strict.predict(mismatch)

    fallback = we.RuleBasedWhatIfBaseline()
    out = we.PrecomputedValidatedModelPredictor(outputs, fallback).predict(mismatch)
    assert out == fallback.predict(mismatch)
    assert out.prediction_source == "rule_based_rollout"

    match = strict.predict(make_input("pass", target_index=stored_target))
    assert match.prediction_source == "validated_model"
    assert match.target_index == stored_target


@pytest.mark.parametrize(
    "entry",
    [
        {"positions_m": [[[1, 1]] * 10] * 5},
        stored_output(positions_m=[[[1, 1]] * 9] * 5),
        stored_output(positions_m=[[[15, 1]] * 10] * 5),
        stored_output(positions_m=[[[math.nan, 1]] * 10] * 5),
        stored_output(positions_m=[[None] * 10] * 5),
        stored_output(ball_positions_m=[[1, 1]] * 4),
        stored_output(target_index=2),  # not a pass
    ],
)
def test_precomputed_predictor_rejects_malformed_outputs(entry):
    with pytest.raises(ValueError, match="w1"):
        we.PrecomputedValidatedModelPredictor({"w1": {"drive": entry}})


def test_precomputed_predictor_rejects_a_validated_fallback():
    model = we.PrecomputedValidatedModelPredictor({})
    with pytest.raises(ValueError, match="fallback"):
        we.PrecomputedValidatedModelPredictor({}, fallback=model)


# --- Evaluation ---


class Offset:
    """Constant velocity shifted by a known error, which depends on the action."""

    name = "offset"
    prediction_source = "rule_based_rollout"
    model_version = "offset-v1"
    metres = {"pass": 1.0, "drive": 2.0, "shot": 3.0}

    def __init__(self):
        self.seen = []

    def predict(self, inp):
        self.seen.append(inp.action)
        out = we.ConstantVelocityBaseline().predict(inp)
        d = self.metres[inp.action]
        # The final step is off by twice as much, so that FDE differs from ADE.
        return replace(
            out,
            positions_m=tuple(
                tuple((x - d * (1 + (n == 4)), y) for x, y in row)
                for n, row in enumerate(out.positions_m)
            ),
        )


def test_evaluation_by_action_scores_only_the_observed_action():
    predictor = Offset()
    windows = [make_window(a) for a in ("shot", "pass", "drive", "pass")]
    report = we.evaluate_observed_actions(windows, predictor)

    assert report.evaluated_on_observed_actions_only is True
    assert predictor.seen == ["shot", "pass", "drive", "pass"]
    assert report.predictor_name == "offset"
    assert {a: m.sample_count for a, m in report.by_action.items()} == {
        "pass": 2, "drive": 1, "shot": 1,
    }  # fmt: skip
    for action, metres in Offset.metres.items():
        assert report.by_action[action].ade_m == pytest.approx(1.2 * metres)
        assert report.by_action[action].fde_m == pytest.approx(2 * metres)
    assert report.overall.ade_m == pytest.approx(1.2 * 7 / 4)
    assert report.overall.evaluated_player_steps == 200


def test_evaluation_tracks_data_quality_separately():
    windows = [
        make_window(),
        make_window(extrapolated={(3, 1)}),
        make_window(missing={(15, 0), (14, 0)}),
        make_window(no_ball={15}),
        make_window(missing={(10, 7)}, no_ball=set(range(16))),
    ]
    report = we.evaluate_observed_actions(windows, we.ConstantVelocityBaseline())
    quality = report.by_data_quality

    assert {name: m.sample_count for name, m in quality.items()} == {
        "complete_measured": 2,  # the missing-ball window has all its players
        "has_extrapolated": 1,
        "has_extrapolated_ball": 0,
        "has_missing_players": 1,
        "missing_ball": 1,
    }
    assert quality["has_missing_players"].evaluated_player_steps == 48
    assert quality["has_missing_players"].skipped_missing_anchor == 1
    assert quality["missing_ball"].skipped_missing_anchor == 1
    assert quality["complete_measured"].skipped_missing_anchor == 0
    assert quality["missing_ball"].ball_sample_count == 1
    assert quality["missing_ball"].ball_ade_m == pytest.approx(0, abs=1e-9)
    assert quality["missing_ball"].ball_fde_m is None
    assert report.overall.sample_count == 4
    assert report.overall.skipped_missing_anchor == 1


def test_extrapolated_future_positions_are_not_ground_truth():
    def corrupt(points, index):
        return (*points[:index], (-14.0, -7.5), *points[index + 1 :])

    # The extrapolated coordinates are present and far off, so scoring them shows.
    window = make_window(extrapolated={(15, 1)}, extrapolated_ball={14, 15})
    window = replace(
        window,
        positions_m=(*window.positions_m[:15], corrupt(window.positions_m[15], 1)),
        ball_xy_m=corrupt(corrupt(window.ball_xy_m, 14), 15),
    )
    assert window.measured_mask[15][1] is False
    assert not window.has_missing_players and not window.has_missing_ball

    report = we.evaluate_observed_actions([window], we.ConstantVelocityBaseline())
    m = report.overall
    assert m.evaluated_player_steps == 49
    assert m.ade_m == pytest.approx(0, abs=1e-9)
    assert m.fde_m == pytest.approx(0, abs=1e-9)
    assert m.ball_sample_count == 1
    assert m.ball_ade_m == pytest.approx(0, abs=1e-9)
    assert m.ball_fde_m is None
    assert report.by_data_quality["has_extrapolated"] == m
    assert report.by_data_quality["has_extrapolated_ball"] == m


def test_extrapolated_ball_is_tracked_separately_from_players():
    windows = [
        make_window(extrapolated_ball={3}),  # history only: the future still counts
        make_window(extrapolated_ball=set(range(11, 16))),
        make_window(extrapolated={(3, 1)}),
    ]
    report = we.evaluate_observed_actions(windows, we.ConstantVelocityBaseline())
    ball = report.by_data_quality["has_extrapolated_ball"]
    assert (ball.sample_count, ball.ball_sample_count) == (2, 1)
    assert ball.evaluated_player_steps == 100
    assert report.by_data_quality["has_extrapolated"].sample_count == 1
    assert report.by_data_quality["missing_ball"].sample_count == 0


@pytest.mark.parametrize("windows", [[], [make_window(missing={(10, 0)})]])
def test_empty_and_fully_skipped_evaluations(windows):
    report = we.evaluate_observed_actions(windows, we.ConstantVelocityBaseline())
    assert report.overall == we.SliceMetrics(
        0, 0, None, None, 0, None, None, len(windows)
    )
    assert set(report.by_action) == set(ACTIONS)
    assert set(report.by_data_quality) == set(we.DATA_QUALITY_SLICES)
    assert report.by_action["shot"].ade_m is None


def test_compare_predictors_on_the_same_windows():
    windows = [make_window(a) for a in ACTIONS] + [make_window(missing={(10, 0)})]
    stored = {WINDOW_ID: {a: stored_output() for a in ACTIONS}}
    stored[WINDOW_ID]["pass"]["target_index"] = 2
    predictors = [
        we.ConstantVelocityBaseline(),
        we.RuleBasedWhatIfBaseline(),
        we.PrecomputedValidatedModelPredictor(stored),
    ]
    reports = we.compare_predictors(windows, predictors)

    assert list(reports) == [p.name for p in predictors]
    for report in reports.values():
        assert report.evaluated_on_observed_actions_only is True
        assert report.overall.sample_count == 3
        assert report.overall.skipped_missing_anchor == 1
    assert reports["constant_velocity"].overall.ade_m == pytest.approx(0, abs=1e-9)
    assert reports["rule_based_whatif"].overall.ade_m > 0
    assert reports["precomputed_validated_model"].prediction_source == "validated_model"

    with pytest.raises(ValueError, match="unique"):
        we.compare_predictors(windows, [predictors[0], predictors[0]])


def test_report_with_any_fallback_is_not_labelled_validated():
    predictor = we.PrecomputedValidatedModelPredictor(
        {WINDOW_ID: {"pass": stored_output(target_index=2)}},
        fallback=we.ConstantVelocityBaseline(),
    )
    report = we.evaluate_observed_actions(
        [make_window("pass"), make_window("shot")], predictor
    )
    assert report.prediction_source == "rule_based_rollout"
    assert report.model_version == "baseline-constant-velocity-v1+model-v1"
