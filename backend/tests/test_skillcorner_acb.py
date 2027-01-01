"""Offline tests for the dataset adapters, using synthetic data only."""

from __future__ import annotations

import pytest

from app import datasets
from app.datasets import skillcorner_acb as sc
from app.datasets import sportvu_norm as sv
from app.schemas import Result
from app.worker import _compute_metrics as worker_metrics

GAME = sc.TRAIN_GAME_IDS[0]
ATTACK = [11, 12, 13, 14, 15]
DEFENSE = [21, 22, 23, 24, 25]


def make_player(player_id, x, y, detected=1, error=1.0):
    return {
        "xyz": [x, y, 0],
        "speed": 1.0,
        "jersey": str(player_id),
        "playerId": player_id,
        "isDetected": detected,
        "predError": error,
    }


def make_frame(index, period=1, extrapolated=(), absent=(), ball=1.0):
    def side(ids, offset):
        return [
            make_player(
                pid,
                5.0 * i + offset,
                6.0 * i - 12,
                0 if pid in extrapolated else 1,
                5.0 if pid in extrapolated else 1.0,
            )
            for i, pid in enumerate(ids)
            if pid not in absent
        ]

    return {
        "frameIdx": index,
        "wallClock": index * 40,
        "gameClock": 600 - index / 25,
        "gameClockStopped": False,
        "period": period,
        "shotClock": 20.0,
        "homePlayers": side(ATTACK, 0.0),
        "awayPlayers": side(DEFENSE, 3.0),
        "ball": {}
        if ball is None
        else {"xyz": [1.0, 2.0, 4.0], "speed": 3.0, "isDetected": ball, "predError": 2},
    }


def dead_frame(index):
    return {**make_frame(index), "homePlayers": [], "awayPlayers": [], "ball": {}}


def make_pass(frame=100, **overrides):
    return {
        "id": f"pass-{frame}",
        "chanceId": "c1",
        "period": 1,
        "startFrame": frame,
        "passerId": 11,
        "receiverId": 12,
        "toReceiverId": None,
        "complete": True,
        "turnover": False,
        **overrides,
    }


def make_events(**tables):
    chance = {
        "id": "c1",
        "period": 1,
        "startFrame": 0,
        "endFrame": 1000,
        "offPlayerIds": ATTACK,
        "defPlayerIds": DEFENSE,
        "usable": True,
    }
    return {
        "chances": [chance],
        "passes": [],
        "drives": [],
        "shots": [],
        "dribbles": [],
        **tables,
    }


def extract(events, frames=None, **kwargs):
    frames = [make_frame(i) for i in range(301)] if frames is None else frames
    return sc.extract_action_windows(GAME, frames, events, **kwargs)


def convert(frames, **kwargs):
    options = {"start_frame": 0, "end_frame": 25, "title": "ACB sample", **kwargs}
    return sc.convert_skillcorner_segment_to_result(
        GAME, frames, ATTACK, DEFENSE, **options
    )


# --- Splits ------------------------------------------------------------------


def test_splits_are_disjoint_and_cover_all_ten_games():
    train, val, test = map(
        set, (sc.TRAIN_GAME_IDS, sc.VAL_GAME_IDS, sc.TEST_GAME_IDS)
    )
    assert not (train & val or train & test or val & test)
    assert len(sc.ALL_ACB_GAME_IDS) == len(train | val | test) == 10
    assert sc.split_games_by_match(reversed(sc.ALL_ACB_GAME_IDS)) == {
        "train": sc.TRAIN_GAME_IDS[::-1],
        "val": sc.VAL_GAME_IDS[::-1],
        "test": sc.TEST_GAME_IDS[::-1],
    }
    assert [sc.get_match_split(g) for g in (114243, 184439, 191313)] == [
        "train",
        "val",
        "test",
    ]


@pytest.mark.parametrize("game_ids", [[999], [GAME, 999], [GAME, GAME]])
def test_split_rejects_unknown_and_repeated_games(game_ids):
    with pytest.raises(ValueError):
        sc.split_games_by_match(game_ids)


def test_split_rejects_game_assigned_to_two_splits(monkeypatch):
    monkeypatch.setitem(sc._SPLITS, "val", (GAME,))
    with pytest.raises(ValueError, match="exactly one"):
        sc.get_match_split(GAME)


# --- Normalization -----------------------------------------------------------


def test_feet_to_fiba_metres_converts_and_clamps():
    assert sc.skillcorner_ft_to_fiba_m(0, 0) == (0.0, 0.0)
    assert sc.skillcorner_ft_to_fiba_m(10, -10) == (3.048, -3.048)
    assert sc.skillcorner_ft_to_fiba_m(47, 25) == (14.0, 7.5)
    assert sc.skillcorner_ft_to_fiba_m(-99, -99) == (-14.0, -7.5)
    with pytest.raises(ValueError):
        sc.skillcorner_ft_to_fiba_m(float("nan"), 0)


def test_normalize_is_detected():
    assert all(sc.normalize_is_detected(v) is True for v in (1, 1.0, True))
    assert all(sc.normalize_is_detected(v) is False for v in (0, 0.0, False, None))
    for bad in (0.5, 2, "1", float("nan")):
        with pytest.raises(ValueError):
            sc.normalize_is_detected(bad)


def test_load_player_id_aliases(tmp_path):
    path = tmp_path / "player_id_aliases.csv"
    path.write_text(
        "player_id,player_name,canonical_player_id\n59129,A,59129\n59237,B,59129\n",
        encoding="utf-8",
    )
    assert sc.load_player_id_aliases(path) == {59129: 59129, 59237: 59129}
    assert sc.load_player_id_aliases(tmp_path / "absent.csv") == {}


# --- Schema inspection -------------------------------------------------------


def test_inspection_reports_detection_dead_time_and_pass_quirks():
    frames = [
        make_frame(0, extrapolated=(11, 12)),
        make_frame(1, ball=0.0),
        make_frame(2, absent=(25,), ball=None),
        dead_frame(3),
    ]
    events = make_events(
        passes=[
            make_pass(),
            make_pass(110, receiverId=11),
            make_pass(
                120, receiverId=None, toReceiverId=21, complete=False, turnover=True
            ),
        ]
    )
    del events["drives"]
    report = sc.inspect_skillcorner_schema(
        frames, events, {"homeTeam": {"players": [{"playerId": i} for i in ATTACK]}}
    )

    assert (report.total_frames, report.dead_time_frames) == (4, 1)
    assert report.players.measured_count == 27
    assert report.players.extrapolated_count == 2
    assert report.players.measured_ratio == pytest.approx(27 / 29)
    assert report.players.measured_pred_error_mean_ft == 1.0
    assert report.players.extrapolated_pred_error_mean_ft == 5.0
    assert (report.ball.measured_count, report.ball.extrapolated_count) == (1, 1)
    assert report.live_frames_without_ball == 1
    assert report.live_frames_without_ten_players == 1
    assert report.event_table_counts == {
        "passes": 3,
        "drives": 0,
        "dribbles": 0,
        "shots": 0,
        "chances": 1,
    }
    assert report.passer_equals_receiver == 1
    assert report.intercepted_to_receiver_id_populated == 1
    text = "\n".join(report.warnings)
    for expected in ("'drives' is missing", "toReceiverId", "5 tracked player ids"):
        assert expected in text


def test_inspection_of_empty_input_has_no_ratios():
    report = sc.inspect_skillcorner_schema([], {})
    assert report.players.measured_ratio is None
    assert report.ball.measured_pred_error_mean_ft is None
    assert "no tracking frames" in report.warnings


# --- Action windows ----------------------------------------------------------


def test_windows_cover_all_actions_with_the_2s_to_1s_contract():
    events = make_events(
        shots=[{"id": "s", "chanceId": "c1", "startFrame": 200, "shooterId": 13}],
        drives=[{"id": "d", "chanceId": "c1", "startFrame": 150, "ballhandlerId": 12}],
        passes=[make_pass(100)],
        dribbles=[{"chanceId": "c1", "frame": f} for f in (44, 45, 95, 96)],
    )
    windows = extract(events)
    assert [(w.action, w.actor_player_id, w.target_player_id) for w in windows] == [
        ("pass", 11, 12),
        ("drive", 12, None),
        ("shot", 13, None),
    ]
    window = windows[0]
    assert window.split == "train"
    # Same sampling as world_model.py: range(at - 55, at + 21, 5).
    assert window.frame_indices == tuple(range(45, 121, 5))
    assert window.frame_indices[10] == window.anchor_frame == 95
    assert window.frame_indices[11] == window.event_frame == 100
    assert window.history_dribble_count == 2
    assert window.player_ids == (*ATTACK, *DEFENSE)
    assert len(window.positions_m) == 16
    assert window.positions_m[0][1] == sc.skillcorner_ft_to_fiba_m(5, -6)
    assert all(all(row) for row in window.measured_mask)
    assert not window.has_missing_players
    assert not window.has_extrapolated_positions
    assert not window.has_missing_ball


def test_default_history_excludes_the_release_and_zero_offset_is_opt_in():
    events = make_events(passes=[make_pass(100)])
    [default] = extract(events)
    assert extract(events, anchor_offset_frames=-5) == [default]
    assert max(default.frame_indices[:11]) < default.event_frame

    [window] = extract(events, anchor_offset_frames=0)
    assert window.frame_indices == tuple(range(50, 126, 5))
    assert window.anchor_frame == window.event_frame == window.frame_indices[10] == 100


@pytest.mark.parametrize(
    "overrides",
    [
        {"receiverId": None, "toReceiverId": 21, "complete": False, "turnover": True},
        {"toReceiverId": 21, "turnover": True},
        {"complete": False},
        {"receiverId": 11},
        {"receiverId": 21},
        {"receiverId": None, "toReceiverId": 12},
    ],
)
def test_pass_target_is_rejected_unless_a_teammate_caught_it(overrides):
    [window] = extract(make_events(passes=[make_pass(**overrides)]))
    assert window.target_player_id is None


@pytest.mark.parametrize("include", [False, True])
def test_window_masks_separate_measured_extrapolated_and_missing(include):
    frames = [
        make_frame(
            i,
            extrapolated=(12,) if i == 95 else (),
            absent=(25,) if i == 100 else (),
            ball={95: 0.0, 100: None}.get(i, 1.0),
        )
        for i in range(301)
    ]
    [window] = extract(
        make_events(passes=[make_pass()]), frames, include_extrapolated=include
    )
    assert window.extrapolated_mask[10][1] and not window.measured_mask[10][1]
    assert (window.positions_m[10][1] is not None) is include
    assert window.positions_m[11][9] is None
    assert not window.measured_mask[11][9] and not window.extrapolated_mask[11][9]
    assert window.ball_extrapolated_mask[10] and not window.ball_measured_mask[10]
    assert (window.ball_xy_m[10] is not None) is include
    assert window.ball_xy_m[11] is None and not window.ball_extrapolated_mask[11]
    assert window.has_missing_players
    assert window.has_extrapolated_positions
    assert window.has_missing_ball


def test_windows_reject_period_changes_and_absent_frames():
    events = make_events(passes=[make_pass()])
    crossing = [make_frame(i, period=1 if i < 120 else 2) for i in range(301)]
    assert extract(events, crossing) == []
    assert extract(events, [make_frame(i) for i in range(301) if i != 120]) == []
    assert extract(make_events(passes=[make_pass(period=2)])) == []


@pytest.mark.parametrize(
    "chance_update",
    [
        {"offPlayerIds": ATTACK[:4]},
        {"defPlayerIds": None},
        {"defPlayerIds": [11, 22, 23, 24, 25]},
        {"usable": False},
        {"startFrame": 46},
        {"offPlayerIds": DEFENSE, "defPlayerIds": ATTACK},
    ],
)
def test_windows_reject_unreliable_chances(chance_update):
    events = make_events(passes=[make_pass()])
    events["chances"][0].update(chance_update)
    assert extract(events) == []


def test_actions_sharing_an_anchor_are_ambiguous_and_dropped():
    events = make_events(
        passes=[make_pass(100), make_pass(150)],
        drives=[{"chanceId": "c1", "startFrame": 100, "ballhandlerId": 11}],
    )
    assert [w.anchor_frame for w in extract(events)] == [145]


def test_aliases_apply_to_roster_events_and_tracking():
    events = make_events(passes=[make_pass(receiverId=912)])
    events["chances"][0]["offPlayerIds"] = [11, 912, 13, 14, 15]
    [window] = extract(events, player_aliases={912: 12})
    assert window.target_player_id == 12
    assert not window.has_missing_players


def test_windows_reject_unknown_game():
    with pytest.raises(ValueError):
        sc.extract_action_windows(999, [], make_events())


# --- Result conversion -------------------------------------------------------


def test_conversion_of_measured_segment_is_ready_and_matches_worker_metrics():
    payload = convert(
        [make_frame(i) for i in range(25)],
        player_metadata={11: {"jersey": "7", "firstName": "A", "lastName": "B"}},
    )
    result = Result.model_validate(payload)
    [scene] = result.scenes
    assert result.data_source == "open_dataset_demo"
    assert result.clip.duration_ms == 1000
    assert [f.t_ms for f in scene.frames] == [0, 200, 400, 600, 800]
    assert [p.role for p in result.players] == ["attack"] * 5 + ["defense"] * 5
    assert [p.label for p in result.players[:2]] == ["7 A B", "Player 12"]
    assert scene.review_state == "ready" and scene.issues == []
    frame = payload["scenes"][0]["frames"][0]
    assert frame["metrics"] == worker_metrics(frame["positions"])
    assert frame["ball_xy_m"] == [0.305, 0.61]
    assert result.pipeline_meta.ball_status == "verified"
    assert "10 open ACB games" in result.pipeline_meta.caveat
    assert "individual player-style modeling" in result.pipeline_meta.caveat


def test_conversion_withholds_extrapolated_players_by_default():
    frames = [make_frame(i, extrapolated=(12,) if i == 5 else ()) for i in range(25)]
    [scene] = Result.model_validate(convert(frames)).scenes
    frame = scene.frames[1]
    assert [p.player_id for p in frame.positions if p.xy_m is None] == ["sc-12"]
    assert frame.review_state == scene.review_state == "review_required"
    assert frame.issues == scene.issues == ["missing_players"]
    assert frame.metrics is None
    assert scene.frames[0].review_state == "ready"
    assert scene.frames[0].metrics is not None


def test_conversion_with_extrapolated_players_needs_review_without_metrics():
    frames = [make_frame(i, extrapolated=(12,)) for i in range(25)]
    result = Result.model_validate(convert(frames, include_extrapolated=True))
    for frame in result.scenes[0].frames:
        assert all(p.xy_m is not None for p in frame.positions)
        assert frame.review_state == "review_required"
        assert frame.issues == ["quality_unreviewed"]
        assert frame.metrics is None
    assert "extrapolated" in result.pipeline_meta.caveat


def test_conversion_reports_missing_and_extrapolated_players_independently():
    # Every frame has both problems, so neither may hide the other.
    frames = [make_frame(i, extrapolated=(12,), absent=(25,)) for i in range(25)]
    result = Result.model_validate(convert(frames, include_extrapolated=True))
    [scene] = result.scenes
    for item in (scene, *scene.frames):
        assert item.issues == ["missing_players", "quality_unreviewed"]
        assert item.review_state == "review_required"
    assert all(frame.metrics is None for frame in scene.frames)
    assert "Includes extrapolated positions" in result.pipeline_meta.caveat

    # Withheld extrapolations are only missing: nothing extrapolated is shown.
    withheld = Result.model_validate(convert(frames))
    assert withheld.scenes[0].issues == ["missing_players"]
    assert "Includes extrapolated positions" not in withheld.pipeline_meta.caveat


@pytest.mark.parametrize("include", [False, True])
def test_conversion_never_fills_absent_players_or_frames(include):
    frames = [
        make_frame(0, absent=(25,)),
        dead_frame(5),
        *(make_frame(i) for i in (15, 20)),
    ]
    [scene] = Result.model_validate(
        convert(frames, include_extrapolated=include)
    ).scenes
    nulls = [sum(p.xy_m is None for p in f.positions) for f in scene.frames]
    assert nulls == [1, 10, 10, 0, 0]
    for frame in scene.frames[:3]:
        assert frame.metrics is None and frame.issues == ["missing_players"]


@pytest.mark.parametrize("include", [False, True])
def test_conversion_shows_only_measured_ball(include):
    hidden = Result.model_validate(
        convert([make_frame(i, ball=0.0) for i in range(25)],
                include_extrapolated=include)
    )
    assert hidden.pipeline_meta.ball_status == "unverified_hidden"
    assert all(f.ball_xy_m is None for f in hidden.scenes[0].frames)

    mixed = Result.model_validate(
        convert([make_frame(i, ball=1.0 if i == 0 else 0.0) for i in range(25)],
                include_extrapolated=include)
    )
    assert mixed.pipeline_meta.ball_status == "verified"
    assert [f.ball_xy_m is not None for f in mixed.scenes[0].frames] == [
        True, False, False, False, False,
    ]


def test_conversion_accepts_30s_and_rejects_invalid_segments():
    frames = [make_frame(i) for i in range(760)]
    assert len(convert(frames, end_frame=750)["scenes"][0]["frames"]) == 150
    for bad in ({"end_frame": 751}, {"end_frame": 0}):
        with pytest.raises(ValueError, match="segment must be within"):
            convert(frames, **bad)
    with pytest.raises(ValueError, match="no tracking frames"):
        convert([])
    with pytest.raises(ValueError, match="period"):
        convert([make_frame(0), make_frame(5, period=2)])
    with pytest.raises(ValueError, match="roster"):
        sc.convert_skillcorner_segment_to_result(
            GAME, frames, ATTACK, ATTACK, start_frame=0, end_frame=25, title="x"
        )


# --- SportVU (internal only) -------------------------------------------------


def make_moments(count=26, period=1, absent=()):
    return [
        [
            period,
            1_450_000_000_000 + i * 40,
            700 - i / 25,
            20.0,
            None,
            [[-1, -1, 47.0, 25.0, 5.0]]
            + [[1, p, 47.0 + i, 25.0, 0.0] for p in ATTACK + DEFENSE if p not in absent],
        ]
        for i in range(count)
    ]


def test_sportvu_coordinates_match_fiba_court():
    assert sv.sportvu_ft_to_fiba_m(47, 25) == (0.0, 0.0)
    assert sv.sportvu_ft_to_fiba_m(0, 0) == (-14.0, 7.5)
    assert sv.sportvu_ft_to_fiba_m(94, 50) == (14.0, -7.5)
    assert sv.sportvu_ft_to_fiba_m(200, -20) == (14.0, 7.5)


def test_sportvu_requires_explicit_internal_confirmation():
    assert sv.INTERNAL_ONLY is True
    assert sv.PUBLIC_REDISTRIBUTION_ALLOWED is False
    assert not hasattr(datasets, "normalize_sportvu_sequence")
    with pytest.raises(PermissionError):
        sv.normalize_sportvu_sequence(make_moments(), ATTACK, DEFENSE)
    with pytest.raises(PermissionError):
        sv.normalize_sportvu_sequence(
            make_moments(), ATTACK, DEFENSE, confirm_internal_use_only=False
        )


def test_sportvu_sequence_is_normalized_to_5hz():
    frames = sv.normalize_sportvu_sequence(
        make_moments(absent=(25,)), ATTACK, DEFENSE, confirm_internal_use_only=True
    )
    assert [f["t_ms"] for f in frames] == [0, 200, 400, 600, 800, 1000]
    assert frames[1]["positions_m"][0] == sv.sportvu_ft_to_fiba_m(52, 25)
    assert frames[0]["positions_m"][9] is None
    assert frames[0]["ball_xy_m"] == (0.0, 0.0)
    with pytest.raises(ValueError, match="period"):
        sv.normalize_sportvu_sequence(
            make_moments(2) + make_moments(2, period=2),
            ATTACK,
            DEFENSE,
            confirm_internal_use_only=True,
        )


def test_resample_handles_jitter_but_rejects_gaps_and_disorder():
    jittered = [{"t_ms": t} for t in (0, 41, 79, 121, 160, 203, 240)]
    assert [f["t_ms"] for f in sv.resample_25hz_to_5hz(jittered)] == [0, 200]
    assert sv.resample_25hz_to_5hz([]) == []
    with pytest.raises(ValueError, match="gap"):
        sv.resample_25hz_to_5hz([{"t_ms": 0}, {"t_ms": 400}])
    with pytest.raises(ValueError, match="increasing"):
        sv.resample_25hz_to_5hz([{"t_ms": 0}, {"t_ms": 0}])
