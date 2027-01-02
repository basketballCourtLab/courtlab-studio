"""Acceptance tests for the coach workspace, run on labelled synthetic fixtures."""

from __future__ import annotations

import json
import shlex
import sys
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from itertools import count
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import REPO_ROOT
from app.db import job_row_to_schema
from app.main import create_app
from app.quarter_worker import plan_quarter_chunks
from app.schemas import Result
from app.tactics_geometry import (
    compute_extended_frame_metrics,
    find_consecutive_valid_windows,
)
from test_prototype_api import _generate_mp4, _login, _make_settings

FIXTURE_DIR = Path(__file__).parent / "fixtures"
FIXTURE_NAMES = (
    "uncalibrated_result.json",
    "unverified_ball_result.json",
    "wm18_tactical_fixture.json",
)
QUARTERS = "/api/v2/quarter-jobs"
CURATED_IDS = {
    "curated-pick-and-roll",
    "curated-weakside-kickout",
    "curated-transition-split",
}


def _fixture(name: str) -> dict:
    return json.loads((FIXTURE_DIR / name).read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def clip(tmp_path_factory) -> bytes:
    return _generate_mp4(tmp_path_factory.mktemp("clip") / "clip.mp4", 3.0)


@pytest.fixture(scope="module")
def quarter_video(tmp_path_factory) -> bytes:
    return _generate_mp4(tmp_path_factory.mktemp("quarter") / "quarter.mp4", 75.0)


def _command_app(tmp_path: Path, script: str, *args: str, **overrides):
    """An app whose analysis command runs script; argv[-1] is the output path."""
    path = tmp_path / "command.py"
    path.write_text(script, encoding="utf-8")
    settings = _make_settings(
        tmp_path,
        **{
            "worker_mode": "command",
            "worker_command": shlex.join([sys.executable, str(path), *args]),
            **overrides,
        },
    )
    return create_app(settings, start_worker=False)


def _payload_app(tmp_path: Path, payload: dict, **overrides):
    source = tmp_path / "payload.json"
    source.write_text(json.dumps(payload), encoding="utf-8")
    script = "import shutil, sys\nshutil.copyfile(sys.argv[1], sys.argv[-1])\n"
    return _command_app(tmp_path, script, str(source), **overrides)


def _analyze(app, client: TestClient, clip: bytes) -> dict:
    assert _login(client, "coach@courtlab.local").status_code == 200
    res = client.post("/api/jobs", files={"video": ("clip.mp4", clip, "video/mp4")})
    assert res.status_code == 202, res.text
    app.state.worker.process_sync(res.json()["id"])
    return client.get(f"/api/jobs/{res.json()['id']}").json()


def _saved_path(app, job_id: str) -> Path:
    row = app.state.db.get_job_internal(job_id)
    return app.state.storage.resolve_path(row["result_key"])


def _run_payload(tmp_path: Path, clip: bytes, payload: dict, **overrides):
    """Returns the job, the result on disk and the result from the API."""
    app = _payload_app(tmp_path, payload, **overrides)
    with TestClient(app) as client:
        job = _analyze(app, client, clip)
        assert job["error"] is None
        saved = json.loads(_saved_path(app, job["id"]).read_text(encoding="utf-8"))
        served = client.get(f"/api/jobs/{job['id']}/result")
        assert served.status_code == 200
        return job, saved, served.json()


# --- Fixtures -----------------------------------------------------------------


@pytest.mark.parametrize("name", FIXTURE_NAMES)
def test_fixtures_are_valid_and_labelled(name: str) -> None:
    result = Result.model_validate(_fixture(name))
    assert result.data_source == "synthetic"
    assert result.pipeline_meta.is_synthetic is True
    assert "TEST FIXTURE" in result.clip.title
    assert "TEST FIXTURE" in result.pipeline_meta.caveat


def test_tactical_fixture_supports_its_candidates() -> None:
    payload = _fixture("wm18_tactical_fixture.json")
    (scene,) = payload["scenes"]
    frames = scene["frames"]
    assert [frame["t_ms"] for frame in frames] == list(range(0, 3000, 200))
    for frame in frames:
        assert frame["metrics"] == compute_extended_frame_metrics(
            frame["positions"], payload["players"]
        )

    centers = {frames[i]["t_ms"] for i in find_consecutive_valid_windows(frames)}
    events = scene["tactical_events"]
    assert {e["event_type"] for e in events} == {
        "on_ball_screen",
        "off_ball_screen",
        "drive",
    }
    for event in events:
        assert event["t_ms"] in centers
        assert event["window_end_ms"] - event["window_start_ms"] == 12 * 200
        assert event["source"] == "fixture_example"
        assert event["review_status"] == "candidate"
        assert event["consecutive_valid_frames"] == 13
        assert "not a real detection" in event["caveat"]
        assert "Coach review required" in event["caveat"]


# --- Command worker -----------------------------------------------------------


def test_uncalibrated_result_has_no_metrics(tmp_path: Path, clip: bytes) -> None:
    payload = _fixture("uncalibrated_result.json")
    frames = payload["scenes"][0]["frames"]
    assert all(frame["metrics"] is None for frame in frames)
    # A worker that wrongly sends metrics for an uncalibrated court.
    for frame in frames:
        frame["metrics"] = compute_extended_frame_metrics(
            frame["positions"], payload["players"]
        )
        assert frame["metrics"] is not None

    job, saved, served = _run_payload(tmp_path, clip, payload)
    assert job["state"] == "review_required"
    assert job["valid_10player_coverage_pct"] == 0
    for result in (saved, served):
        (scene,) = result["scenes"]
        assert scene["review_state"] == "review_required"
        assert scene["calibration_status"] == "uncalibrated"
        assert result["pipeline_meta"]["calibration_status"] == "uncalibrated"
        for frame in scene["frames"]:
            assert frame["metrics"] is None
            assert frame["review_state"] == "review_required"


def test_unverified_ball_is_cleared(tmp_path: Path, clip: bytes) -> None:
    payload = _fixture("unverified_ball_result.json")
    (scene,) = payload["scenes"]
    assert all(frame["ball_xy_m"] for frame in scene["frames"])
    assert all(path["ball_positions_m"] for path in scene["prediction"]["paths"])

    _, saved, served = _run_payload(tmp_path, clip, payload)
    for result in (saved, served):
        (scene,) = result["scenes"]
        assert len(scene["frames"]) == 5
        assert all(frame["ball_xy_m"] is None for frame in scene["frames"])
        assert len(scene["prediction"]["paths"]) == 2
        for path in scene["prediction"]["paths"]:
            assert path["ball_positions_m"] is None


@pytest.mark.parametrize(
    ("script", "overrides"),
    [
        pytest.param(
            # Even a complete result is not trusted after a failure.
            "import shutil, sys\n"
            "shutil.copyfile(sys.argv[1], sys.argv[-1])\n"
            "sys.exit(3)\n",
            {},
            id="non-zero-exit",
        ),
        pytest.param("", {}, id="missing-output"),
        pytest.param(
            "import sys\nopen(sys.argv[-1], 'w').write('{\"scenes\": [')\n",
            {},
            id="malformed-json",
        ),
        pytest.param(
            "import sys\nopen(sys.argv[-1], 'w').write('{}')\n", {}, id="invalid-schema"
        ),
        pytest.param("", {"worker_command": None}, id="missing-command"),
    ],
)
def test_command_failure_never_becomes_synthetic(
    tmp_path: Path, clip: bytes, script: str, overrides: dict
) -> None:
    source = str(FIXTURE_DIR / "wm18_tactical_fixture.json")
    app = _command_app(tmp_path, script, source, **overrides)
    with TestClient(app) as client:
        job = _analyze(app, client, clip)
        assert job["state"] == "failed"
        assert job["error"]["code"] == "analysis_failed"
        assert job["result_available"] is False
        assert (job["worker_mode"], job["is_synthetic"]) == ("command", False)

        res = client.get(f"/api/jobs/{job['id']}/result")
        assert res.status_code == 409
        assert res.json()["error"]["code"] == "no_result"

        assert app.state.db.get_job_internal(job["id"])["result_key"] is None
        assert not app.state.storage.exists(f"results/{job['id']}.json")


@pytest.mark.parametrize(
    ("enabled", "break_at", "kept"),
    [
        pytest.param(False, None, [], id="gate-off"),
        pytest.param(True, None, [1200, 1400, 1600], id="gate-on-15-frames"),
        # Only the first event is still centred on a full window.
        pytest.param(True, 13, [1200], id="gate-on-13-frames"),
        pytest.param(True, 12, [], id="gate-on-12-frames"),
    ],
)
def test_wm18_gate(
    tmp_path: Path, clip: bytes, enabled: bool, break_at: int | None, kept: list[int]
) -> None:
    payload = _fixture("wm18_tactical_fixture.json")
    (scene,) = payload["scenes"]
    for event in scene["tactical_events"]:
        event["source"] = "wm18_candidate"
    if break_at is not None:
        # Every frame from here on lacks a player.
        for frame in scene["frames"][break_at:]:
            frame["positions"][9]["xy_m"] = None

    _, saved, served = _run_payload(
        tmp_path, clip, payload, wm18_tactics_enabled=enabled
    )
    for result in (saved, served):
        events = result["scenes"][0]["tactical_events"]
        if kept:
            assert [event["t_ms"] for event in events] == kept
            assert {event["consecutive_valid_frames"] for event in events} == {
                break_at or 15
            }
            assert {event["review_status"] for event in events} == {"candidate"}
        else:
            assert events is None


def test_wm18_gate_on_fixture_examples(tmp_path: Path, clip: bytes) -> None:
    payload = _fixture("wm18_tactical_fixture.json")
    off, on = tmp_path / "off", tmp_path / "on"
    off.mkdir()
    on.mkdir()
    _, saved, _ = _run_payload(off, clip, payload, wm18_tactics_enabled=False)
    assert saved["scenes"][0]["tactical_events"] is None
    _, saved, _ = _run_payload(on, clip, payload, wm18_tactics_enabled=True)
    # Examples keep the label and caveat that set them apart from detections.
    # Only the count changes, to the length of the whole valid run.
    assert saved["scenes"][0]["tactical_events"] == [
        {**event, "consecutive_valid_frames": 15}
        for event in payload["scenes"][0]["tactical_events"]
    ]


# --- Coach review -------------------------------------------------------------


def test_review_workflow_preserves_the_original(tmp_path: Path, clip: bytes) -> None:
    payload = _fixture("wm18_tactical_fixture.json")
    original_candidates = deepcopy(payload["scenes"][0]["original_candidates"])
    app = _payload_app(tmp_path, payload, wm18_tactics_enabled=True)
    with TestClient(app) as client, TestClient(app) as other:
        job_id = _analyze(app, client, clip)["id"]
        url = f"/api/jobs/{job_id}/reviews"
        path = _saved_path(app, job_id)
        original = path.read_bytes()
        served = client.get(f"/api/jobs/{job_id}/result").json()

        def assign(player_id: str, slot: str) -> dict:
            attack = slot[0] == "A"
            return {
                "player_id": player_id,
                "scene_slot": slot,
                "team": slot[0],
                "role": "attack" if attack else "defense",
                "candidate_id": f"fixture-scene-01-{player_id}",
            }

        def review(decision: str) -> dict:
            return {
                "scene_id": "scene-01",
                "calibration_decision": decision,
                "roster_decision": decision,
                # Differs from the suggested slots.
                "roster_assignments": [assign("p01", "A2"), assign("p02", "A1")],
                "tactical_event_decisions": [
                    {"event_id": "fixture-on-ball-screen", "decision": decision},
                ],
            }

        def review_status() -> str:
            return client.get(f"/api/jobs/{job_id}").json()["review_status"]

        for revision, decision in enumerate(("confirmed", "rejected", "confirmed"), 1):
            res = client.post(url, json=review(decision))
            assert res.status_code == 201, res.text
            record = res.json()
            assert record["revision"] == revision
            assert record["original_candidates_preserved"] is True
            for key, value in review(decision).items():
                assert record[key] == value
            assert review_status() == decision

        for duplicate in (
            [assign("p01", "A1"), assign("p02", "A1")],
            [assign("p01", "A1"), assign("p01", "A2")],
        ):
            res = client.post(
                url, json={**review("confirmed"), "roster_assignments": duplicate}
            )
            assert res.status_code == 400
            assert res.json()["error"]["code"] == "invalid_request"

        assert _login(other, "coach-b@courtlab.local").status_code == 200
        for res in (other.get(url), other.post(url, json=review("rejected"))):
            assert res.status_code == 404
            assert res.json()["error"]["code"] == "not_found"

        # Refused requests added no revision.
        items = client.get(url).json()["items"]
        assert [item["revision"] for item in items] == [1, 2, 3]
        assert path.read_bytes() == original
        assert client.get(f"/api/jobs/{job_id}/result").json() == served
        assert served["scenes"][0]["original_candidates"] == original_candidates


# --- Quarter prototype --------------------------------------------------------


def _quarter_app(tmp_path: Path):
    settings = _make_settings(tmp_path, quarter_mode_enabled=True)
    return create_app(settings, start_worker=False)


def _upload_quarter(client: TestClient, video: bytes) -> str:
    """Uploads with the default 30 s chunks and 2 s overlap."""
    assert _login(client, "coach@courtlab.local").status_code == 200
    res = client.post(QUARTERS, json={"title": "1Q", "total_bytes": len(video)})
    assert res.status_code == 201, res.text
    job_id = res.json()["id"]
    res = client.put(
        f"{QUARTERS}/{job_id}/upload", content=video, headers={"Upload-Offset": "0"}
    )
    assert res.status_code == 200, res.text
    return job_id


def _quarter_calls(job_id: str) -> list[tuple[str, str]]:
    url = f"{QUARTERS}/{job_id}"
    return [
        ("GET", url),
        ("GET", f"{url}/upload"),
        ("PUT", f"{url}/upload"),
        ("GET", f"{url}/chunks"),
        ("POST", f"{url}/chunks/1/retry"),
        ("GET", f"{url}/video"),
    ]


def _fail_chunk_1(monkeypatch) -> None:
    import app.quarter_worker as module

    build = module._build_synthetic_frames

    def flaky(chunk):
        if chunk["chunk_index"] == 1:
            raise RuntimeError("simulated chunk failure")
        return build(chunk)

    monkeypatch.setattr(module, "_build_synthetic_frames", flaky)


def test_quarter_mode_is_off_by_default(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    assert settings.quarter_mode_enabled is False
    assert settings.quarter_real_inference_enabled is False
    calls = [("GET", QUARTERS), ("POST", QUARTERS), *_quarter_calls("quarter-1")]
    with TestClient(create_app(settings, start_worker=False)) as client:
        for status, code in ((401, "unauthenticated"), (403, "feature_disabled")):
            for method, url in calls:
                res = client.request(method, url)
                assert res.status_code == status, (method, url)
                assert res.json()["error"]["code"] == code
            _login(client, "coach@courtlab.local")


def test_quarter_boundaries_have_no_duplicates(
    tmp_path: Path, quarter_video: bytes
) -> None:
    app = _quarter_app(tmp_path)
    with TestClient(app) as client:
        job_id = _upload_quarter(client, quarter_video)
        app.state.quarter_worker.process_all_chunks_sync(job_id)
        url = f"{QUARTERS}/{job_id}"
        manifest = client.get(url).json()
        duration_ms = manifest["job"]["duration_ms"]
        assert duration_ms == 75_000

        items = client.get(f"{url}/chunks").json()["items"]
        assert [(i["canonical_start_ms"], i["canonical_end_ms"]) for i in items] == [
            (0, 28_000),
            (28_000, 56_000),
            (56_000, 75_000),
        ]
        for item in items:
            assert item["context_end_ms"] - item["context_start_ms"] <= 30_000
        times = [frame["t_ms"] for item in items for frame in item["frames"]]
        assert len(times) == len(set(times))
        assert all(0 <= t_ms < duration_ms for t_ms in times)
        assert times == list(range(0, duration_ms, 200))

        # 1 s of context is 5 frames per shared edge.
        assert [i["deduplicated_overlap_frames"] for i in items] == [5, 10, 5]
        for chunks in (items, manifest["chunks"]):
            assert all(chunk["roster_review_required"] is True for chunk in chunks)
            assert [chunk["roster_reset_reason"] for chunk in chunks] == [
                "initial",
                "cut_or_substitution",
                "cut_or_substitution",
            ]


def test_quarter_retry_touches_only_the_failed_chunk(
    tmp_path: Path, quarter_video: bytes, monkeypatch
) -> None:
    # Stored times have one-second resolution, so each reading moves a second on;
    # otherwise an unwanted update could go unnoticed.
    start, ticks = datetime.now(timezone.utc), count()
    monkeypatch.setattr(
        "app.db._utc_now", lambda: start + timedelta(seconds=next(ticks))
    )
    app = _quarter_app(tmp_path)
    worker = app.state.quarter_worker
    with TestClient(app) as client:
        job_id = _upload_quarter(client, quarter_video)
        url = f"{QUARTERS}/{job_id}"
        with monkeypatch.context() as patch:
            _fail_chunk_1(patch)
            worker.process_all_chunks_sync(job_id)

        before = client.get(url).json()
        job, chunks = before["job"], before["chunks"]
        assert job["state"] == "partial_ready"
        assert (job["completed_chunks"], job["failed_chunks"]) == (2, 1)
        assert chunks[1]["state"] == "failed"
        assert chunks[1]["error"]["code"] == "analysis_failed"
        # Chunks 0 and 2 cover 47 of 75 s.
        assert job["processed_coverage_pct"] == 62.67
        assert 0 < job["valid_10player_coverage_pct"] <= job["processed_coverage_pct"]
        items = client.get(f"{url}/chunks").json()["items"]
        assert [item["chunk_index"] for item in items] == [0, 2]

        analyzed = []
        analyze = worker._analyze_chunk

        def tracked(quarter_job_id, chunk, timings):
            analyzed.append(chunk["chunk_index"])
            analyze(quarter_job_id, chunk, timings)

        monkeypatch.setattr(worker, "_analyze_chunk", tracked)
        assert client.post(f"{url}/chunks/1/retry").status_code == 202
        worker.process_all_chunks_sync(job_id)
        assert analyzed == [1]

        after = client.get(url).json()
        job = after["job"]
        assert job["state"] == "ready"
        assert job["processed_coverage_pct"] == 100.0
        assert job["valid_10player_coverage_pct"] <= job["processed_coverage_pct"]
        assert after["chunks"][0] == chunks[0]
        assert after["chunks"][2] == chunks[2]
        assert after["chunks"][1]["retry_count"] == 1
        assert after["chunks"][1]["updated_at"] > chunks[1]["updated_at"]


def test_quarter_is_private_to_its_owner(
    tmp_path: Path, quarter_video: bytes, monkeypatch
) -> None:
    app = _quarter_app(tmp_path)
    with TestClient(app) as owner, TestClient(app) as other:
        job_id = _upload_quarter(owner, quarter_video)
        # With a failed chunk and a full video, only ownership explains a 404.
        _fail_chunk_1(monkeypatch)
        app.state.quarter_worker.process_all_chunks_sync(job_id)
        before = owner.get(f"{QUARTERS}/{job_id}").json()

        assert _login(other, "coach-b@courtlab.local").status_code == 200
        assert other.get(QUARTERS).json() == {"items": []}
        for method, url in _quarter_calls(job_id):
            res = other.request(method, url)
            assert res.status_code == 404, (method, url)
            assert res.json()["error"]["code"] == "not_found"
        assert owner.get(f"{QUARTERS}/{job_id}").json() == before

        statuses = [
            owner.request(method, url).status_code
            for method, url in _quarter_calls(job_id)
        ]
        # 409: the upload is already complete.
        assert statuses == [200, 200, 409, 200, 202, 200]


# --- Review regressions -------------------------------------------------------


def _estimate(payload: dict) -> None:
    for frame in payload["scenes"][0]["frames"]:
        frame["observation_status"] = "estimated"


def _duplicate_player(payload: dict) -> None:
    for frame in payload["scenes"][0]["frames"]:
        frame["positions"][1]["player_id"] = frame["positions"][0]["player_id"]


@pytest.mark.parametrize(
    "spoil",
    [
        pytest.param(
            lambda p: p["scenes"][0].update(calibration_status="uncalibrated"),
            id="scene-uncalibrated",
        ),
        pytest.param(
            lambda p: p["pipeline_meta"].update(calibration_status="uncalibrated"),
            id="pipeline-uncalibrated",
        ),
        pytest.param(
            lambda p: p["scenes"][0].update(review_state="review_required"),
            id="scene-not-ready",
        ),
        pytest.param(_estimate, id="estimated"),
        pytest.param(_duplicate_player, id="duplicate-player"),
    ],
)
def test_invalid_frames_lose_metrics_coverage_and_events(
    tmp_path: Path, clip: bytes, spoil
) -> None:
    payload = _fixture("wm18_tactical_fixture.json")
    spoil(payload)
    job, saved, served = _run_payload(
        tmp_path, clip, payload, wm18_tactics_enabled=True
    )
    assert job["valid_10player_coverage_pct"] == 0.0
    for result in (saved, served):
        (scene,) = result["scenes"]
        assert {frame["review_state"] for frame in scene["frames"]} == {"ready"}
        assert all(frame["metrics"] is None for frame in scene["frames"])
        assert scene["tactical_events"] is None
        assert result["pipeline_meta"]["valid_10player_coverage_pct"] == 0.0


@pytest.mark.parametrize("source", ["wm18_candidate", "fixture_example"])
def test_wm18_events_need_their_own_valid_window(
    tmp_path: Path, clip: bytes, source: str
) -> None:
    payload = _fixture("wm18_tactical_fixture.json")
    (scene,) = payload["scenes"]
    good = {**scene["tactical_events"][0], "source": source}
    # The scene has valid windows, centred on 1200, 1400 and 1600 only.
    scene["tactical_events"] = [
        {**good, "review_status": "confirmed", "consecutive_valid_frames": 99},
        {**good, "id": "off-grid", "t_ms": 1300, "window_start_ms": 100,
         "window_end_ms": 2500},
        {**good, "id": "too-late", "t_ms": 1800, "window_start_ms": 600,
         "window_end_ms": 3000},
        {**good, "id": "wrong-start", "window_start_ms": 200},
        {**good, "id": "wrong-end", "window_end_ms": 2600},
        {**good, "id": "wrong-scene", "scene_id": "scene-02"},
    ]
    _, saved, served = _run_payload(
        tmp_path, clip, payload, wm18_tactics_enabled=True
    )
    for result in (saved, served):
        assert result["scenes"][0]["tactical_events"] == [
            {**good, "review_status": "candidate", "consecutive_valid_frames": 15}
        ]


def test_legacy_mock_jobs_are_labelled_synthetic(tmp_path: Path) -> None:
    app = create_app(_make_settings(tmp_path), start_worker=False)
    db = app.state.db
    for job_id, version in (("old-mock", "mock-v1"), ("old-command", "command-v1")):
        db.create_job(job_id, "coach-a", "Old", None, version)
    # Even before the backfill, a mock job never looks real.
    row = db.get_job_internal("old-mock")
    assert row["is_synthetic"] is None
    assert job_row_to_schema(row).is_synthetic is True

    db.init()
    db.init()
    row = db.get_job_internal("old-mock")
    assert (row["worker_mode"], row["is_synthetic"]) == ("mock", 1)
    row = db.get_job_internal("old-command")
    assert (row["worker_mode"], row["is_synthetic"]) == (None, None)


def test_stored_result_is_sanitized_on_read_only(tmp_path: Path) -> None:
    app = create_app(_make_settings(tmp_path), start_worker=False)
    payload = _fixture("wm18_tactical_fixture.json")
    frame = payload["scenes"][0]["frames"][0]
    frame["observation_status"] = "estimated"
    frame["ball_xy_m"] = [0, 0]
    app.state.storage.save_result_json("demo-job-01", payload)
    path = _saved_path(app, "demo-job-01")
    before = path.read_bytes()
    with TestClient(app) as client:
        _login(client, "coach@courtlab.local")
        res = client.get("/api/jobs/demo-job-01/result")
        assert res.status_code == 200
        (scene,) = res.json()["scenes"]
        assert scene["tactical_events"] is None
        assert scene["frames"][0]["metrics"] is None
        assert scene["frames"][0]["ball_xy_m"] is None
        assert scene["frames"][1]["metrics"] is not None
    assert path.read_bytes() == before


def test_stored_quarter_chunk_is_sanitized_on_read_only(
    tmp_path: Path, quarter_video: bytes
) -> None:
    app = _quarter_app(tmp_path)
    storage = app.state.storage
    with TestClient(app) as client:
        job_id = _upload_quarter(client, quarter_video)
        app.state.quarter_worker.process_all_chunks_sync(job_id)
        key = app.state.db.get_quarter_chunk(job_id, 0)["result_key"]
        chunk = storage.load_quarter_chunk_json(key)
        frames = chunk["frames"]
        frames[0]["ball_xy_m"] = [0, 0]
        frames[1]["observation_status"] = "estimated"
        frames[2]["review_state"] = "review_required"
        frames[3]["positions"][1]["player_id"] = frames[3]["positions"][0]["player_id"]
        event = _fixture("wm18_tactical_fixture.json")["scenes"][0]["tactical_events"][0]
        chunk["tactical_events"] = [event]
        storage.save_quarter_chunk_json(job_id, 0, chunk)
        before = storage.resolve_path(key).read_bytes()

        item = client.get(f"{QUARTERS}/{job_id}/chunks?limit=1").json()["items"][0]
        assert item["tactical_events"] == []
        assert item["frames"][0]["ball_xy_m"] is None
        assert [f["metrics"] is None for f in item["frames"][:5]] == [
            False, True, True, True, False,
        ]
        assert storage.resolve_path(key).read_bytes() == before


@pytest.mark.parametrize("duration_ms", [1, 28_001, 75_000, 1_800_000])
@pytest.mark.parametrize("chunk_ms", [5_000, 10_000, 30_000])
@pytest.mark.parametrize("overlap_ms", [0, 501, 2_000])
def test_quarter_context_never_exceeds_the_chunk_duration(
    duration_ms: int, chunk_ms: int, overlap_ms: int
) -> None:
    chunks = plan_quarter_chunks(duration_ms, chunk_ms, overlap_ms)
    position = 0
    for chunk in chunks:
        start, end = chunk["canonical_start_ms"], chunk["canonical_end_ms"]
        assert start == position < end
        position = end
        assert chunk["context_end_ms"] - chunk["context_start_ms"] <= chunk_ms
        assert chunk["context_start_ms"] == max(0, start - overlap_ms // 2)
        assert chunk["context_end_ms"] == min(
            duration_ms, end + overlap_ms - overlap_ms // 2
        )
    assert position == duration_ms


@pytest.mark.parametrize("duration_ms", [30_001, 75_000, 1_800_000])
@pytest.mark.parametrize("chunk_ms", [5_000, 10_000, 30_000])
@pytest.mark.parametrize("overlap_ms", [0, 1, 501, 2_000])
def test_adjacent_quarter_contexts_share_at_most_the_overlap(
    duration_ms: int, chunk_ms: int, overlap_ms: int
) -> None:
    chunks = plan_quarter_chunks(duration_ms, chunk_ms, overlap_ms)
    assert len(chunks) > 1
    for left, right in zip(chunks, chunks[1:]):
        shared = max(
            0,
            min(left["context_end_ms"], right["context_end_ms"])
            - max(left["context_start_ms"], right["context_start_ms"]),
        )
        assert shared <= overlap_ms


def test_default_quarter_plan() -> None:
    first, second = plan_quarter_chunks(75_000)[:2]
    assert (first["canonical_start_ms"], first["canonical_end_ms"]) == (0, 28_000)
    assert (first["context_start_ms"], first["context_end_ms"]) == (0, 29_000)
    assert (second["canonical_start_ms"], second["canonical_end_ms"]) == (28_000, 56_000)
    assert (second["context_start_ms"], second["context_end_ms"]) == (27_000, 57_000)


def test_review_validation_is_strict(tmp_path: Path, clip: bytes) -> None:
    payload = _fixture("wm18_tactical_fixture.json")
    (scene,) = payload["scenes"]
    # p10 is on the clip's roster but not in this scene.
    scene["scene_players"] = payload["players"][:9]
    app = _payload_app(tmp_path, payload, wm18_tactics_enabled=True)
    with TestClient(app) as client:
        job_id = _analyze(app, client, clip)["id"]
        url = f"/api/jobs/{job_id}/reviews"
        assignment = {
            "player_id": "p01",
            "scene_slot": "A1",
            "team": "A",
            "role": "attack",
            "candidate_id": "fixture-scene-01-p01",
        }
        event = {"event_id": "fixture-drive", "decision": "confirmed"}
        review = {
            "scene_id": "scene-01",
            "calibration_decision": "confirmed",
            "roster_decision": "confirmed",
            "roster_assignments": [assignment],
            "tactical_event_decisions": [event],
        }
        for bad in (
            {"tactical_event_decisions": [event, {**event, "decision": "rejected"}]},
            {"roster_assignments": [{**assignment, "team": "B"}]},
            {"roster_assignments": [{**assignment, "candidate_id": "unknown"}]},
            {"roster_assignments": [{**assignment, "player_id": "p10"}]},
            {"roster_assignments": []},
        ):
            res = client.post(url, json={**review, **bad})
            assert res.status_code == 400, bad
            assert res.json()["error"]["code"] == "invalid_request"
        assert client.get(url).json() == {"items": []}
        assert client.post(url, json=review).status_code == 201
        no_roster = {"roster_decision": "unavailable", "roster_assignments": []}
        assert client.post(url, json={**review, **no_roster}).status_code == 201


def test_notes_check_sign_in_before_the_body(tmp_path: Path) -> None:
    url = "/api/jobs/demo-job-01/notes"
    with TestClient(create_app(_make_settings(tmp_path), start_worker=False)) as client:
        for status, code in ((401, "unauthenticated"), (400, "invalid_request")):
            for body in (b"{bad", b"", b"[]", b"{}", b"\xff"):
                res = client.post(
                    url, content=body, headers={"Content-Type": "application/json"}
                )
                assert res.status_code == status, body
                assert res.json()["error"]["code"] == code
            _login(client, "coach@courtlab.local")


def test_uploads_check_sign_in_before_the_form(tmp_path: Path) -> None:
    multipart = "multipart/form-data"
    bodies = [
        (multipart, b"no boundary"),
        (f"{multipart}; boundary=x", b"not a part"),
        (f"{multipart}; boundary=x", b'--x\r\nContent-Disposition: form-data\r\n\r\n1'),
        # The video sent as text, and a label sent as a file.
        (
            f"{multipart}; boundary=x",
            b'--x\r\nContent-Disposition: form-data; name="video"\r\n\r\n1\r\n--x--\r\n',
        ),
        (
            f"{multipart}; boundary=x",
            b'--x\r\nContent-Disposition: form-data; name="video"; filename="a.mp4"'
            b"\r\n\r\n1\r\n"
            b'--x\r\nContent-Disposition: form-data; name="title"; filename="t"'
            b"\r\n\r\n1\r\n--x--\r\n",
        ),
        ("application/json", b"{bad"),
        ("application/json", b""),
    ]
    with TestClient(create_app(_make_settings(tmp_path), start_worker=False)) as client:
        for status, code in ((401, "unauthenticated"), (400, "invalid_request")):
            for content_type, body in bodies:
                res = client.post(
                    "/api/jobs", content=body, headers={"Content-Type": content_type}
                )
                assert res.status_code == status, (content_type, body)
                assert res.json()["error"]["code"] == code
            _login(client, "coach@courtlab.local")


def test_review_checks_sign_in_before_the_body(tmp_path: Path) -> None:
    url = "/api/jobs/demo-job-01/reviews"
    with TestClient(create_app(_make_settings(tmp_path), start_worker=False)) as client:
        for status, code in ((401, "unauthenticated"), (400, "invalid_request")):
            for body in (b"{bad", b"", b"[]", b"{}", b"\xff"):
                res = client.post(
                    url, content=body, headers={"Content-Type": "application/json"}
                )
                assert res.status_code == status, body
                assert res.json()["error"]["code"] == code
            _login(client, "coach@courtlab.local")


def _create_quarter(client: TestClient, size: int) -> str:
    assert _login(client, "coach@courtlab.local").status_code == 200
    return client.post(QUARTERS, json={"title": "1Q", "total_bytes": size}).json()["id"]


def test_quarter_upload_offset_follows_the_file(
    tmp_path: Path, quarter_video: bytes
) -> None:
    app = _quarter_app(tmp_path)
    db, storage = app.state.db, app.state.storage
    with TestClient(app) as client:
        job_id = _create_quarter(client, len(quarter_video))
        url = f"{QUARTERS}/{job_id}/upload"
        path = storage.resolve_path(db.get_quarter_job_internal(job_id)["video_key"])

        # Stopped after writing the file but before updating the database.
        path.write_bytes(quarter_video[:100])
        res = client.put(
            url, content=quarter_video[100:200], headers={"Upload-Offset": "100"}
        )
        assert res.status_code == 200, res.text
        assert res.json()["uploaded_bytes"] == 200

        # The file lost data that the database had recorded.
        path.write_bytes(quarter_video[:50])
        assert client.get(url).json()["uploaded_bytes"] == 50
        assert db.get_quarter_job_internal(job_id)["uploaded_bytes"] == 50
        # A request still holding an old position cannot overwrite a newer one.
        db.sync_quarter_upload_bytes(job_id, 200, 999)
        assert db.get_quarter_job_internal(job_id)["uploaded_bytes"] == 50

        res = client.put(
            url, content=quarter_video[50:], headers={"Upload-Offset": "50"}
        )
        assert res.json()["upload_complete"] is True
        assert path.read_bytes() == quarter_video


@pytest.mark.parametrize("marked_complete", [False, True])
@pytest.mark.parametrize(
    ("method", "suffix"), [("GET", ""), ("GET", "/upload"), ("PUT", "/upload")]
)
def test_quarter_recovers_when_planning_was_missed(
    tmp_path: Path, quarter_video: bytes, marked_complete: bool, method: str, suffix: str
) -> None:
    app = _quarter_app(tmp_path)
    db, storage = app.state.db, app.state.storage
    size = len(quarter_video)
    with TestClient(app) as client:
        job_id = _create_quarter(client, size)
        url = f"{QUARTERS}/{job_id}"
        key = db.get_quarter_job_internal(job_id)["video_key"]
        storage.append_quarter_video_chunk(key, 0, quarter_video, size)
        if marked_complete:
            db.update_quarter_job_upload(job_id, size, True)

        res = client.request(method, url + suffix, headers={"Upload-Offset": str(size)})
        assert res.status_code == 200, res.text
        manifest = client.get(url).json()
        assert manifest["job"]["state"] == "queued"
        assert manifest["job"]["upload_complete"] is True
        assert len(manifest["chunks"]) == 3


def test_quarter_is_not_complete_until_planned(
    tmp_path: Path, quarter_video: bytes, monkeypatch
) -> None:
    app = _quarter_app(tmp_path)
    db = app.state.db
    with TestClient(app, raise_server_exceptions=False) as client:
        job_id = _create_quarter(client, len(quarter_video))
        url = f"{QUARTERS}/{job_id}"

        def crash(*_args):
            raise RuntimeError("simulated crash while planning")

        with monkeypatch.context() as patch:
            patch.setattr(db, "create_quarter_chunks", crash)
            res = client.put(
                f"{url}/upload", content=quarter_video, headers={"Upload-Offset": "0"}
            )
            assert res.status_code == 500
        row = db.get_quarter_job_internal(job_id)
        assert (row["state"], row["upload_complete"]) == ("uploading", 0)
        assert client.get(url).json()["job"]["state"] == "queued"


def test_capabilities_never_claim_real_quarter_inference(tmp_path: Path) -> None:
    settings = _make_settings(
        tmp_path, quarter_mode_enabled=True, quarter_real_inference_enabled=True
    )
    with TestClient(create_app(settings, start_worker=False)) as client:
        caps = client.get("/api/capabilities").json()
        assert caps["quarter_mode_enabled"] is True
        assert caps["quarter_real_inference_enabled"] is False


# --- Public demos -------------------------------------------------------------


def test_public_demos_exclude_test_fixtures(tmp_path: Path) -> None:
    demo_dir = REPO_ROOT / "data" / "demos"
    allowlist = json.loads((demo_dir / "public_allowlist.json").read_text("utf-8"))
    assert set(allowlist["allowed_demo_ids"]) == CURATED_IDS
    assert len(allowlist["allowed_demo_ids"]) == 3
    assert allowlist["allow_unconfirmed_third_party_assets"] is False

    app = create_app(_make_settings(tmp_path), start_worker=False)
    with TestClient(app) as client:
        items = client.get("/api/demos").json()["items"]
        assert {item["id"] for item in items} == CURATED_IDS
        assert {item["data_source"] for item in items} == {"fictional_curated_demo"}
        assert client.get("/api/demos/curated-pick-and-roll/result").status_code == 200
        for name in FIXTURE_NAMES:
            for demo_id in (Path(name).stem, _fixture(name)["job_id"]):
                res = client.get(f"/api/demos/{demo_id}/result")
                assert res.status_code == 404, demo_id
            assert not list(demo_dir.rglob(name))
