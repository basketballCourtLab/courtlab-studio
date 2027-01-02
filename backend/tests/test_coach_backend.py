from __future__ import annotations

import json
import shlex
import sqlite3
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.db import Database, job_row_to_schema
from app.main import create_app
from app.schemas import Result
from app.worker import _build_mock_result
from test_prototype_api import _generate_mp4, _login, _make_settings


@pytest.fixture(scope="module")
def mp4(tmp_path_factory) -> bytes:
    return _generate_mp4(tmp_path_factory.mktemp("video") / "a.mp4", 6.0)


def _upload(client: TestClient, mp4: bytes, **data) -> dict:
    assert _login(client, "coach@courtlab.local").status_code == 200
    res = client.post(
        "/api/jobs", data=data, files={"video": ("a.mp4", mp4, "video/mp4")}
    )
    assert res.status_code == 202, res.text
    return res.json()


def _run_command(tmp_path: Path, mp4: bytes, payload: dict, **overrides):
    """Process one upload through an external command that returns payload."""
    source = tmp_path / "payload.json"
    source.write_text(json.dumps(payload), encoding="utf-8")
    script = tmp_path / "fake.py"
    script.write_text("import shutil, sys\nshutil.copyfile(sys.argv[1], sys.argv[-1])\n")
    app = create_app(
        _make_settings(
            tmp_path,
            worker_mode="command",
            worker_command=shlex.join([sys.executable, str(script), str(source)]),
            **overrides,
        ),
        start_worker=False,
    )
    with TestClient(app) as client:
        job_id = _upload(client, mp4)["id"]
        app.state.worker.process_sync(job_id)
        job = client.get(f"/api/jobs/{job_id}").json()
        return job, client.get(f"/api/jobs/{job_id}/result").json()


def test_legacy_database_is_migrated_idempotently(tmp_path: Path) -> None:
    path = tmp_path / "old.db"
    conn = sqlite3.connect(path)
    conn.executescript(
        """
        CREATE TABLE jobs (
            id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, title TEXT NOT NULL,
            state TEXT NOT NULL, video_key TEXT, result_key TEXT,
            pipeline_version TEXT NOT NULL, duration_ms INTEGER, error_code TEXT,
            error_message TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        INSERT INTO jobs VALUES ('old', 'u', 'Old', 'ready', NULL, 'r', 'mock-v1',
            2400, NULL, NULL, 't', 't');
        """
    )
    conn.close()
    db = Database(path)
    db.init()
    db.init()
    job = job_row_to_schema(db.get_job_internal("old"))
    db.close()
    assert (job.title, job.duration_ms, job.job_kind) == ("Old", 2400, "clip")
    assert (job.worker_mode, job.is_synthetic) == ("mock", True)


def test_labels_coverage_and_capabilities(tmp_path: Path, mp4: bytes) -> None:
    app = create_app(_make_settings(tmp_path), start_worker=False)
    with TestClient(app) as client:
        caps = client.get("/api/capabilities")
        assert caps.status_code == 200
        assert caps.json()["wm18_tactics_enabled"] is False
        assert caps.json()["limits"]["clip_max_duration_ms"] == 30_000

        job = _upload(client, mp4, game_label=" 결승 ", team_label="  ", quarter_label="1Q")
        assert (job["game_label"], job["team_label"]) == ("결승", None)
        assert job["quarter_label"] == "1Q"
        for field, limit in (
            ("game_label", 120),
            ("team_label", 120),
            ("quarter_label", 64),
        ):
            res = client.post(
                "/api/jobs",
                data={field: "x" * (limit + 1)},
                files={"video": ("a.mp4", mp4, "video/mp4")},
            )
            assert res.status_code == 400
            assert res.json()["error"]["code"] == "invalid_request"

        app.state.worker.process_sync(job["id"])
        job = client.get(f"/api/jobs/{job['id']}").json()
        assert job["analysis_coverage_pct"] == 100.0
        assert job["valid_10player_coverage_pct"] == 50.0
        assert (job["worker_mode"], job["is_synthetic"]) == ("mock", True)
        assert job["review_status"] == "unreviewed"
        demo = client.get("/api/jobs/demo-job-01").json()
        assert demo["valid_10player_coverage_pct"] == 50.0
        assert demo["is_synthetic"] is True


def test_mock_result_is_labelled_and_gated() -> None:
    result = Result.model_validate(_build_mock_result("j", "t", 6000))
    first, second = result.scenes
    assert [p.scene_slot for p in result.players] == [
        f"{team}{n}" for team in "AB" for n in range(1, 6)
    ]
    assert all(f.metrics.attack_area_m2 is not None for f in first.frames)
    assert all(f.metrics is None for f in second.frames)
    assert {f.observation_status for f in second.frames} == {"missing"}
    assert len(first.original_candidates) == 10
    assert len(second.original_candidates) == 8
    assert first.tactical_events is None
    assert result.pipeline_meta.is_synthetic is True
    assert "합성" in result.pipeline_meta.caveat
    assert result.pipeline_meta.wm18_tactics_version is None

    enabled = Result.model_validate(
        _build_mock_result("j", "t", 6000, wm18_tactics_enabled=True)
    )
    (event,) = enabled.scenes[0].tactical_events
    assert (event.source, event.review_status) == ("fixture_example", "candidate")
    assert event.window_end_ms - event.window_start_ms == 12 * 200
    assert enabled.scenes[1].tactical_events is None
    # 2.4 s gives only six ready frames, which is too short for a window.
    short = _build_mock_result("j", "t", 2400, wm18_tactics_enabled=True)
    assert short["scenes"][0]["tactical_events"] is None


def test_missing_command_fails_then_retry(tmp_path: Path, mp4: bytes) -> None:
    app = create_app(
        _make_settings(tmp_path, worker_mode="command"), start_worker=False
    )
    with TestClient(app) as client, TestClient(app) as other:
        job_id = _upload(client, mp4)["id"]
        url = f"/api/jobs/{job_id}/retry"
        assert other.post(url).status_code == 401
        assert _login(other, "coach-b@courtlab.local").status_code == 200
        assert other.post(url).status_code == 404
        assert client.post(url).json()["error"]["code"] == "invalid_state"

        app.state.worker.process_sync(job_id)
        job = client.get(f"/api/jobs/{job_id}").json()
        assert job["state"] == "failed"
        assert job["error"]["code"] == "analysis_failed"
        assert "COURTLAB_WORKER_COMMAND" in job["error"]["message"]
        assert job["is_synthetic"] is False

        retried = client.post(url)
        assert retried.status_code == 202
        assert (retried.json()["state"], retried.json()["error"]) == ("queued", None)
        assert client.post(url).status_code == 409

        app.state.worker.process_sync(job_id)
        row = app.state.db.get_job_internal(job_id)
        app.state.storage.delete(row["video_key"])
        assert client.post(url).status_code == 409


def test_command_metrics_and_coverage_are_enforced(tmp_path: Path, mp4: bytes) -> None:
    payload = _build_mock_result("ext", "t", 6000)
    frames = payload["scenes"][0]["frames"]
    metrics = frames[0]["metrics"]
    frames[0]["positions"][0]["xy_m"] = None
    frames[1]["issues"] = ["uncalibrated"]
    frames[2]["review_state"] = "review_required"
    payload["scenes"][1]["frames"][0]["metrics"] = metrics
    payload["pipeline_meta"]["processed_coverage_pct"] = 1.0
    # Three samples are missing entirely.
    del payload["scenes"][1]["frames"][-3:]

    job, result = _run_command(tmp_path, mp4, payload)
    saved = result["scenes"][0]["frames"]
    assert [f["metrics"] is None for f in saved[:4]] == [True, True, True, False]
    assert result["scenes"][1]["frames"][0]["metrics"] is None
    assert job["analysis_coverage_pct"] == 90.0
    assert job["valid_10player_coverage_pct"] == 40.0
    assert result["pipeline_meta"]["processed_coverage_pct"] == 90.0
    assert (job["worker_mode"], job["is_synthetic"]) == ("command", False)


def test_command_synthetic_source_and_disabled_examples(
    tmp_path: Path, mp4: bytes
) -> None:
    payload = _build_mock_result("ext", "t", 6000, wm18_tactics_enabled=True)
    payload["data_source"] = "synthetic"
    job, result = _run_command(tmp_path, mp4, payload)
    assert (job["worker_mode"], job["is_synthetic"]) == ("command", True)
    assert all(scene["tactical_events"] is None for scene in result["scenes"])


@pytest.mark.parametrize(
    ("enabled", "claimed", "break_window", "kept"),
    [
        (True, 13, False, True),
        (False, 13, False, False),
        # The claimed count is replaced by the server's own.
        (True, 12, False, True),
        (True, 13, True, False),
    ],
)
def test_command_tactics_gate(
    tmp_path: Path,
    mp4: bytes,
    enabled: bool,
    claimed: int,
    break_window: bool,
    kept: bool,
) -> None:
    payload = _build_mock_result("ext", "t", 6000, wm18_tactics_enabled=True)
    scene = payload["scenes"][0]
    scene["tactical_events"][0].update(
        source="wm18_candidate",
        review_status="confirmed",
        consecutive_valid_frames=claimed,
    )
    if break_window:
        # Metrics stay in the payload; enforcement must void them first.
        scene["frames"][7]["issues"] = ["uncalibrated"]
    _, result = _run_command(tmp_path, mp4, payload, wm18_tactics_enabled=enabled)
    events = result["scenes"][0]["tactical_events"]
    if kept:
        assert [event["review_status"] for event in events] == ["candidate"]
        assert events[0]["consecutive_valid_frames"] == 15
    else:
        assert events is None


def test_scene_reviews(tmp_path: Path, mp4: bytes) -> None:
    app = create_app(
        _make_settings(tmp_path, wm18_tactics_enabled=True), start_worker=False
    )
    with TestClient(app) as client, TestClient(app) as other:
        job_id = _upload(client, mp4)["id"]
        url = f"/api/jobs/{job_id}/reviews"
        review = {
            "scene_id": "scene-01",
            "calibration_decision": "confirmed",
            "roster_decision": "confirmed",
            "roster_assignments": [
                {
                    "player_id": "p01",
                    "scene_slot": "A1",
                    "team": "A",
                    "role": "attack",
                }
            ],
        }

        def status() -> str:
            return client.get(f"/api/jobs/{job_id}").json()["review_status"]

        assert other.get(url).status_code == 401
        assert other.post(url, json=review).status_code == 401
        assert _login(other, "coach-b@courtlab.local").status_code == 200
        assert other.get(url).status_code == 404
        assert other.post(url, json=review).status_code == 404
        pending = client.post(url, json=review)
        assert pending.status_code == 409
        assert pending.json()["error"]["code"] == "result_pending"
        app.state.db.update_job_state(job_id, "failed", error_code="analysis_failed")
        assert client.post(url, json=review).json()["error"]["code"] == "no_result"

        app.state.worker.process_sync(job_id)
        row = app.state.db.get_job_internal(job_id)
        result_path = app.state.storage.resolve_path(row["result_key"])
        original = result_path.read_bytes()

        def assign(player_id: str, slot: str) -> dict:
            return {
                "player_id": player_id,
                "scene_slot": slot,
                "team": "A",
                "role": "attack",
            }

        event = {"event_id": "mock-event-scene-01", "decision": "rejected"}
        for bad in (
            {"scene_id": "scene-99"},
            {"roster_assignments": [assign("p01", "A1"), assign("p01", "A2")]},
            {"roster_assignments": [assign("p01", "A1"), assign("p02", "A1")]},
            {"roster_assignments": [assign("p99", "A1")]},
            {"tactical_event_decisions": [{**event, "event_id": "nope"}]},
            {"scene_id": "scene-02", "tactical_event_decisions": [event]},
        ):
            res = client.post(url, json={**review, **bad})
            assert res.status_code == 400, bad
            assert res.json()["error"]["code"] == "invalid_request"
        assert client.get(url).json() == {"items": []}
        assert status() == "unreviewed"

        first = client.post(
            url,
            json={
                **review,
                "roster_assignments": [assign("p01", "A1")],
                "tactical_event_decisions": [event],
            },
        )
        assert first.status_code == 201
        assert first.json()["revision"] == 1
        assert first.json()["original_candidates_preserved"] is True
        assert first.json()["tactical_event_decisions"] == [event]
        assert status() == "in_review"

        second = {**review, "scene_id": "scene-02"}
        for decision, revision, expected in (
            ("rejected", 1, "rejected"),
            ("unavailable", 2, "in_review"),
            ("confirmed", 3, "confirmed"),
        ):
            res = client.post(url, json={**second, "calibration_decision": decision})
            assert res.json()["revision"] == revision
            assert status() == expected

        items = client.get(url).json()["items"]
        assert [(i["scene_id"], i["revision"]) for i in items] == [
            ("scene-01", 1),
            ("scene-02", 1),
            ("scene-02", 2),
            ("scene-02", 3),
        ]
        assert result_path.read_bytes() == original
