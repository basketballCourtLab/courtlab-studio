from __future__ import annotations

import threading
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.errors import ApiError
from app.main import create_app
from app.quarter_worker import (
    _build_synthetic_frames,
    compute_quarter_coverage,
    deduplicate_chunk_frames,
    plan_quarter_chunks,
)
from app.storage import LocalStorage
from test_prototype_api import _generate_mp4, _login, _make_settings

BASE = "/api/v2/quarter-jobs"


@pytest.fixture(scope="module")
def mp4(tmp_path_factory) -> bytes:
    return _generate_mp4(tmp_path_factory.mktemp("video") / "q.mp4", 12.0)


def _app(tmp_path: Path, *, start_worker: bool = False, **overrides):
    settings = _make_settings(tmp_path, **{"quarter_mode_enabled": True, **overrides})
    return create_app(settings, start_worker=start_worker)


def _create(client: TestClient, size: int, **extra) -> dict:
    assert _login(client, "coach@courtlab.local").status_code == 200
    res = client.post(
        BASE,
        # 7 s of context less the 2 s overlap: 5 s canonical intervals.
        json={"title": "1Q", "total_bytes": size, "chunk_duration_ms": 7000, **extra},
    )
    assert res.status_code == 201, res.text
    return res.json()


def _put(client: TestClient, job_id: str, data: bytes, offset: object = 0):
    return client.put(
        f"{BASE}/{job_id}/upload", content=data, headers={"Upload-Offset": str(offset)}
    )


def _uploaded(client: TestClient, mp4: bytes) -> str:
    job_id = _create(client, len(mp4))["id"]
    res = _put(client, job_id, mp4)
    assert res.status_code == 200, res.text
    return job_id


def _job(client: TestClient, job_id: str) -> dict:
    return client.get(f"{BASE}/{job_id}").json()["job"]


@pytest.mark.parametrize("duration", [0, 1, 29_999, 30_000, 30_001, 600_000])
def test_plan_is_contiguous(duration: int) -> None:
    chunks = plan_quarter_chunks(duration)
    edges = [0] + [c["canonical_end_ms"] for c in chunks]
    assert [c["canonical_start_ms"] for c in chunks] == edges[:-1]
    assert edges[-1] == duration
    for c in chunks:
        assert c["context_start_ms"] == max(0, c["canonical_start_ms"] - 1000)
        assert c["context_end_ms"] == min(duration, c["canonical_end_ms"] + 1000)
        assert c["context_end_ms"] - c["context_start_ms"] <= 30_000
        assert c["roster_review_required"] is True
    assert [c["roster_reset_reason"] for c in chunks[:2]] == [
        "initial",
        "cut_or_substitution",
    ][: len(chunks)]


def test_plan_clamps() -> None:
    assert plan_quarter_chunks(20_000, 1, 99_999) == plan_quarter_chunks(
        20_000, 5_000, 2_000
    )
    assert len(plan_quarter_chunks(60_000, 99_999, -5)) == 2


def test_deduplicate_and_merge_without_overlap() -> None:
    raw = [{"t_ms": t, "n": n} for n, t in enumerate([400, 200, 200, 0, 600])]
    kept, dropped = deduplicate_chunk_frames(raw, 200, 600)
    assert ([f["n"] for f in kept], dropped) == ([1, 0], 3)

    times = []
    # 5001 ms chunks also cover boundaries off the 200 ms grid.
    for chunk in plan_quarter_chunks(17_050, 5_001):
        frames, _ = deduplicate_chunk_frames(
            _build_synthetic_frames(chunk),
            chunk["canonical_start_ms"],
            chunk["canonical_end_ms"],
        )
        times += [f["t_ms"] for f in frames]
    assert times == list(range(0, 17_050, 200))


def test_coverage() -> None:
    chunks = [
        {
            "state": state,
            "canonical_start_ms": i * 1000,
            "canonical_end_ms": (i + 1) * 1000,
            "valid_10player_frames": 4,
        }
        for i, state in enumerate(["ready", "review_required", "failed"])
    ]
    assert compute_quarter_coverage(3000, chunks) == (66.67, 53.33)
    assert compute_quarter_coverage(0, []) == (0.0, 0.0)


def test_storage_containment_and_offsets(tmp_path: Path) -> None:
    storage = LocalStorage(tmp_path / "s")
    key = storage.init_quarter_video("q")
    with pytest.raises(ValueError):
        storage.append_quarter_video_chunk("../x.mp4", 0, b"x", 10)
    with pytest.raises(ValueError):
        storage.save_quarter_chunk_json("../../x", 0, {})
    for args, status in (
        ((1, b"x", 10), 409),
        ((0, b"x" * 11, 10), 413),
        ((0, b"x" * 12, 20), 415),
    ):
        with pytest.raises(ApiError) as caught:
            storage.append_quarter_video_chunk(key, *args)
        assert caught.value.status_code == status
    assert storage.resolve_path(key).read_bytes() == b""


def test_auth_gate_and_ownership_order(tmp_path: Path) -> None:
    calls = [
        ("GET", BASE),
        ("POST", BASE),
        ("GET", f"{BASE}/nope"),
        ("GET", f"{BASE}/nope/upload"),
        ("PUT", f"{BASE}/nope/upload"),
        ("GET", f"{BASE}/nope/chunks?limit=999"),
        ("POST", f"{BASE}/nope/chunks/abc/retry"),
        ("GET", f"{BASE}/nope/video"),
    ]
    with TestClient(_app(tmp_path, quarter_mode_enabled=False)) as client:
        for method, url in calls:
            assert client.request(method, url, content=b"{bad").status_code == 401, url
        _login(client, "coach@courtlab.local")
        for method, url in calls:
            res = client.request(method, url, content=b"{bad")
            assert res.status_code == 403, url
            assert res.json()["error"]["code"] == "feature_disabled"

    app = _app(tmp_path)
    with TestClient(app) as client, TestClient(app) as other:
        job_id = _create(client, 100)["id"]
        _login(other, "coach-b@courtlab.local")
        assert other.get(BASE).json() == {"items": []}
        for method, url in calls[2:]:
            url = url.replace("nope", job_id).replace("999", "5").replace("abc", "0")
            assert other.request(method, url).status_code == 404, url
        assert client.post(BASE, content=b"{bad").status_code == 400


def test_create_limits(tmp_path: Path) -> None:
    app = _app(
        tmp_path,
        quarter_max_upload_bytes=1000,
        quarter_max_duration_ms=60_000,
        quarter_chunk_duration_ms=10_000,
        quarter_overlap_ms=500,
    )
    with TestClient(app) as client:
        _login(client, "coach@courtlab.local")
        ok = {"title": "1Q", "total_bytes": 1000}
        for bad, status in (
            ({"total_bytes": 1001}, 413),
            ({"total_bytes": 3_000_000_000}, 413),
            ({"expected_duration_ms": 60_001}, 400),
            ({"chunk_duration_ms": 10_001}, 400),
            ({"overlap_ms": 501}, 400),
            ({"title": "  "}, 400),
        ):
            assert client.post(BASE, json={**ok, **bad}).status_code == status, bad
        job = client.post(BASE, json=ok).json()
        assert (job["chunk_duration_ms"], job["overlap_ms"]) == (10_000, 500)
        assert (job["state"], job["playback_url"]) == ("uploading", None)


def test_resumable_upload_processing_and_paging(
    tmp_path: Path, mp4: bytes, monkeypatch
) -> None:
    monkeypatch.setattr("app.routes.quarter_jobs._WRITE_SIZE", 1000)
    app = _app(tmp_path)
    with TestClient(app) as client:
        job_id = _create(client, len(mp4))["id"]
        url = f"{BASE}/{job_id}"
        assert _put(client, job_id, mp4, "x").status_code == 400
        assert _put(client, job_id, mp4, -1).status_code == 400
        assert _put(client, job_id, b"").status_code == 400
        assert _put(client, job_id, b"not a video!" * 10).status_code == 415
        half = len(mp4) // 2
        assert _put(client, job_id, mp4[:half]).json()["uploaded_bytes"] == half
        mismatch = _put(client, job_id, mp4[:half])
        assert mismatch.status_code == 409
        assert str(half) in mismatch.json()["error"]["message"]
        assert _put(client, job_id, mp4, half).status_code == 413
        assert client.get(f"{url}/upload").json()["uploaded_bytes"] == half
        assert client.get(f"{url}/video").status_code == 404
        done = _put(client, job_id, mp4[half:], half).json()
        assert (done["upload_complete"], done["progress_pct"]) == (True, 100.0)
        assert _put(client, job_id, b"x", len(mp4)).status_code == 409

        assert client.get(f"{url}/video").content == mp4
        part = client.get(f"{url}/video", headers={"Range": "bytes=0-9"})
        assert (part.status_code, part.content) == (206, mp4[:10])

        manifest = client.get(url).json()
        assert manifest["job"]["state"] == "queued"
        assert manifest["job"]["chunk_count"] == 3
        assert client.get(f"{url}/chunks").json()["items"] == []

        worker = app.state.quarter_worker
        worker.process_chunk_sync(job_id, 0)
        assert _job(client, job_id)["state"] == "partial_ready"
        assert client.get(f"{url}/chunks?t_ms=5000").json()["items"] == []
        worker.process_all_chunks_sync(job_id)

        manifest = client.get(url).json()
        job = manifest["job"]
        assert job["state"] == "ready"
        assert job["processed_coverage_pct"] == 100.0
        assert 0 < job["valid_10player_coverage_pct"] < 100
        assert (job["is_synthetic"], job["real_inference_enabled"]) == (True, False)
        assert "합산하지 않으며" in job["partial_aggregation_warning"]
        assert None not in {**job["timings"], "queue_ms": 0}.values()
        assert [c["state"] for c in manifest["chunks"]] == [
            "ready",
            "review_required",
            "ready",
        ]
        assert "frames" not in manifest["chunks"][0]

        page = client.get(f"{url}/chunks").json()
        frames = [f for item in page["items"] for f in item["frames"]]
        assert [f["t_ms"] for f in frames] == list(range(0, job["duration_ms"], 200))
        assert all(f["ball_xy_m"] is None for f in frames)
        flagged = [f for f in frames if f["review_state"] == "review_required"]
        assert flagged and all(f["metrics"] is None for f in flagged)
        assert all(i["deduplicated_overlap_frames"] > 0 for i in page["items"])
        assert all(i["tactical_events"] == [] for i in page["items"])

        def indexes(query: str) -> list[int]:
            items = client.get(f"{url}/chunks?{query}").json()["items"]
            return [item["chunk_index"] for item in items]

        assert indexes("offset=1&limit=1") == [1]
        assert indexes("t_ms=4999") == [0]
        assert indexes("t_ms=5000") == [1]
        assert indexes(f"t_ms={job['duration_ms']}") == [2]
        assert indexes(f"t_ms={job['duration_ms'] + 1}") == []
        for query in ("limit=11", "limit=0", "offset=-1", "t_ms=-1"):
            assert client.get(f"{url}/chunks?{query}").status_code == 400


def test_failed_chunks_retry_alone(tmp_path: Path, mp4: bytes, monkeypatch) -> None:
    app = _app(tmp_path)
    worker, storage = app.state.quarter_worker, app.state.storage
    save = storage.save_quarter_chunk_json
    broken = {0, 1, 2}
    saved = []

    def flaky(job_id, index, data):
        if index in broken:
            raise OSError("disk")
        saved.append(index)
        return save(job_id, index, data)

    monkeypatch.setattr(storage, "save_quarter_chunk_json", flaky)
    with TestClient(app) as client:
        job_id = _uploaded(client, mp4)
        retry = f"{BASE}/{job_id}/chunks/{{}}/retry"
        worker.process_all_chunks_sync(job_id)
        job = _job(client, job_id)
        assert (job["state"], job["failed_chunks"]) == ("failed", 3)
        assert job["error"]["code"] == "analysis_failed"

        broken.clear()
        broken.add(1)
        for index in (0, 1, 2):
            res = client.post(retry.format(index))
            assert res.status_code == 202
            assert (res.json()["state"], res.json()["retry_count"]) == ("queued", 1)
        assert _job(client, job_id)["error"] is None
        worker.process_all_chunks_sync(job_id)
        job = _job(client, job_id)
        assert (job["state"], job["completed_chunks"]) == ("partial_ready", 2)

        assert client.post(retry.format(0)).status_code == 409
        assert client.post(retry.format(99)).status_code == 404
        broken.clear()
        assert client.post(retry.format(1)).status_code == 202
        worker.process_all_chunks_sync(job_id)
        assert saved == [0, 2, 1]
        assert _job(client, job_id)["state"] == "ready"


def test_corrupt_and_overlong_videos_fail(tmp_path: Path, mp4: bytes) -> None:
    app = _app(tmp_path, quarter_max_duration_ms=6_000)
    with TestClient(app) as client:
        for data, text in ((mp4[:40] + b"\0" * 100, "디코딩"), (mp4, "0.1분")):
            job = _job(client, _uploaded(client, data))
            assert (job["state"], job["chunk_count"]) == ("failed", 0)
            assert job["error"]["code"] == "unprocessable_video"
            assert text in job["error"]["message"]


def test_wm18_gate_only_emits_labelled_examples(tmp_path: Path, mp4: bytes) -> None:
    app = _app(tmp_path, wm18_tactics_enabled=True)
    with TestClient(app) as client:
        job_id = _uploaded(client, mp4)
        app.state.quarter_worker.process_all_chunks_sync(job_id)
        items = client.get(f"{BASE}/{job_id}/chunks").json()["items"]
        # Chunk 1 needs review, and chunk 2 is too short for a 13-frame window.
        assert [i["state"] for i in items] == ["ready", "review_required", "ready"]
        assert [len(i["tactical_events"]) for i in items] == [1, 0, 0]
        (event,) = items[0]["tactical_events"]
        assert event["scene_id"] == "chunk-0000"
        assert event["source"] == "fixture_example"
        assert event["review_status"] == "candidate"


def test_wm18_chunk_events_need_their_own_valid_window(
    tmp_path: Path, mp4: bytes
) -> None:
    app = _app(tmp_path, wm18_tactics_enabled=True)
    db, storage = app.state.db, app.state.storage
    with TestClient(app) as client:
        job_id = _uploaded(client, mp4)
        app.state.quarter_worker.process_all_chunks_sync(job_id)
        chunk = storage.load_quarter_chunk_json(
            db.get_quarter_chunk(job_id, 0)["result_key"]
        )

        def served(**changes) -> list[dict]:
            storage.save_quarter_chunk_json(job_id, 0, {**chunk, **changes})
            page = client.get(f"{BASE}/{job_id}/chunks?limit=1").json()
            return page["items"][0]["tactical_events"]

        def at(t_ms: int, **changes) -> dict:
            window = {"window_start_ms": t_ms - 1200, "window_end_ms": t_ms + 1200}
            return {**chunk["tactical_events"][0], "t_ms": t_ms, **window, **changes}

        # Frames 0-4800 are valid, so the centres run from 1200 to 3600.
        good = at(1200)
        events = [
            {**good, "review_status": "confirmed", "consecutive_valid_frames": 99},
            at(3600, id="last-centre"),
            at(3800, id="too-late"),
            at(1300, id="off-grid"),
            at(1200, id="wrong-start", window_start_ms=200),
            at(1200, id="wrong-end", window_end_ms=2600),
            at(1200, id="other-chunk", scene_id="chunk-0001"),
            at(1200, id="unpadded", scene_id="chunk-0"),
        ]
        kept = served(tactical_events=events)
        assert [event["id"] for event in kept] == [good["id"], "last-centre"]
        for event in kept:
            assert event["consecutive_valid_frames"] == 25
            assert event["review_status"] == "candidate"

        assert served(tactical_events=events, state="review_required") == []
        frames = [dict(frame) for frame in chunk["frames"]]
        frames[12]["observation_status"] = "estimated"
        # The 12 frames on either side are one short of a window.
        assert served(tactical_events=events, frames=frames) == []


def test_startup_recovers_only_unfinished_chunks(tmp_path: Path, mp4: bytes) -> None:
    app = _app(tmp_path)
    db = app.state.db
    with TestClient(app) as client:
        stranded = _uploaded(client, mp4)
        app.state.quarter_worker.process_chunk_sync(stranded, 0)
        db.claim_quarter_chunk(stranded, 1)  # Interrupted; chunk 2 never started.
        reviewed = _uploaded(client, mp4)
        for index, state in enumerate(("ready", "review_required", "failed")):
            db.update_quarter_chunk_state(reviewed, index, state)
        uploading = _create(client, 100)["id"]
        db.create_quarter_chunks(uploading, plan_quarter_chunks(4_000))
    finished = [db.get_quarter_chunk(stranded, 0), *db.list_quarter_chunks(reviewed)]

    # Without workers or with quarter mode off, startup changes nothing.
    for options in ({}, {"start_worker": True, "quarter_mode_enabled": False}):
        with TestClient(_app(tmp_path, **options)):
            pass
        states = [chunk["state"] for chunk in db.list_quarter_chunks(stranded)]
        assert states == ["ready", "processing", "queued"]

    restarted = _app(tmp_path, start_worker=True)
    with TestClient(restarted) as client:
        _login(client, "coach@courtlab.local")
        deadline = time.monotonic() + 10
        while _job(client, stranded)["state"] != "ready":
            assert time.monotonic() < deadline
            time.sleep(0.02)
        assert _job(client, stranded)["completed_chunks"] == 3
    assert [
        db.get_quarter_chunk(stranded, 0),
        *db.list_quarter_chunks(reviewed),
    ] == finished
    assert db.get_quarter_chunk(uploading, 0)["state"] == "queued"
    assert db.recover_unfinished_quarter_chunks() == []


def test_background_concurrency_is_bounded(
    tmp_path: Path, mp4: bytes, monkeypatch
) -> None:
    app = _app(tmp_path, start_worker=True, quarter_max_concurrency=2)
    worker = app.state.quarter_worker
    analyze = worker._analyze_chunk
    lock = threading.Lock()
    active = peak = 0

    def tracked(*args):
        nonlocal active, peak
        with lock:
            active += 1
            peak = max(peak, active)
        time.sleep(0.05)
        analyze(*args)
        with lock:
            active -= 1

    monkeypatch.setattr(worker, "_analyze_chunk", tracked)
    with TestClient(app) as client:
        job_id = _uploaded(client, mp4)
        deadline = time.monotonic() + 10
        while _job(client, job_id)["state"] != "ready":
            assert time.monotonic() < deadline
            time.sleep(0.02)
        assert peak == 2
        assert _job(client, job_id)["timings"]["queue_ms"] is not None
