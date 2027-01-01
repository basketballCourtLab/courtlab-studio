from __future__ import annotations

import json
import shlex
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import REPO_ROOT, Settings
from app.main import create_app
from app.schemas import Result
from app.worker import _build_mock_result

FIXTURE_PATH = REPO_ROOT / "data" / "fixtures" / "demo_job_result.json"


def _make_settings(tmp_path: Path, **overrides) -> Settings:
    return Settings(
        db_path=tmp_path / "test.db",
        storage_dir=tmp_path / "storage",
        fixture_path=FIXTURE_PATH,
        **overrides,
    )


def _login(client: TestClient, email: str, password: str = "courtlab-demo"):
    return client.post("/api/auth/login", json={"email": email, "password": password})


def _generate_mp4(output_path: Path, duration_sec: float = 2.4) -> bytes:
    cmd = [
        "ffmpeg",
        "-y",
        "-f",
        "lavfi",
        "-i",
        f"color=c=0x134a3b:s=320x180:d={duration_sec}",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        str(output_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    assert proc.returncode == 0, f"ffmpeg failed: {proc.stderr}"
    return output_path.read_bytes()


def test_health_and_auth_lifecycle(tmp_path: Path) -> None:
    app = create_app(_make_settings(tmp_path), start_worker=False)
    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"

        anonymous_session = {"authenticated": False, "user": None}
        session_before = client.get("/api/auth/session")
        assert session_before.status_code == 200
        assert session_before.json() == anonymous_session
        assert client.get("/api/auth/me").status_code == 401

        protected_requests = [
            ("GET", "/api/jobs", None),
            ("GET", "/api/jobs/demo-job-01", None),
            ("GET", "/api/jobs/demo-job-01/result", None),
            ("GET", "/api/jobs/demo-job-01/notes", None),
            (
                "POST",
                "/api/jobs/demo-job-01/notes",
                {"scene_id": "scene-01", "t_ms": 200, "text": "메모"},
            ),
            ("GET", "/api/jobs/demo-job-01/video", None),
        ]
        for method, path, payload in protected_requests:
            res = client.request(method, path, json=payload)
            assert res.status_code == 401, f"{method} {path} expected 401, got {res.status_code}"
            body = res.json()
            assert body["error"]["code"] == "unauthenticated"
            assert isinstance(body["error"]["message"], str) and body["error"]["message"]

        bad_login = _login(client, "coach@courtlab.local", "wrong-password")
        assert bad_login.status_code == 401
        assert bad_login.json()["error"]["code"] == "unauthenticated"

        ok_login = _login(client, "coach@courtlab.local", "courtlab-demo")
        assert ok_login.status_code == 200
        assert ok_login.json()["email"] == "coach@courtlab.local"
        assert "courtlab_session" in client.cookies

        me_res = client.get("/api/auth/me")
        assert me_res.status_code == 200
        assert me_res.json()["id"] == "coach-a"

        session_active = client.get("/api/auth/session")
        assert session_active.status_code == 200
        assert session_active.json() == {
            "authenticated": True,
            "user": me_res.json(),
        }
        session_token = client.cookies["courtlab_session"]

        logout_res = client.post("/api/auth/logout")
        assert logout_res.status_code == 204

        me_after = client.get("/api/auth/me")
        assert me_after.status_code == 401
        assert me_after.json()["error"]["code"] == "unauthenticated"

        session_after = client.get("/api/auth/session")
        assert session_after.status_code == 200
        assert session_after.json() == anonymous_session

        # A stale cookie for a revoked session is also reported as anonymous.
        stale = client.get(
            "/api/auth/session",
            headers={"Cookie": f"courtlab_session={session_token}"},
        )
        assert stale.status_code == 200
        assert stale.json() == anonymous_session


def test_ownership_isolation(tmp_path: Path) -> None:
    app = create_app(_make_settings(tmp_path), start_worker=False)
    with TestClient(app) as client_a, TestClient(app) as client_b:
        assert _login(client_a, "coach@courtlab.local").status_code == 200
        assert _login(client_b, "coach-b@courtlab.local").status_code == 200

        jobs_a = client_a.get("/api/jobs")
        assert jobs_a.status_code == 200
        assert any(item["id"] == "demo-job-01" for item in jobs_a.json()["items"])
        assert client_a.get("/api/jobs/demo-job-01/result").status_code == 200
        assert client_a.get("/api/jobs/demo-job-01/notes").status_code == 200

        jobs_b = client_b.get("/api/jobs")
        assert jobs_b.status_code == 200
        assert all(item["id"] != "demo-job-01" for item in jobs_b.json()["items"])

        for method, path, payload in [
            ("GET", "/api/jobs/demo-job-01", None),
            ("GET", "/api/jobs/demo-job-01/result", None),
            ("GET", "/api/jobs/demo-job-01/notes", None),
            (
                "POST",
                "/api/jobs/demo-job-01/notes",
                {"scene_id": "scene-01", "t_ms": 200, "text": "타인 메모"},
            ),
            ("GET", "/api/jobs/demo-job-01/video", None),
        ]:
            res = client_b.request(method, path, json=payload)
            assert res.status_code == 404, f"{method} {path} expected 404, got {res.status_code}"
            assert res.json()["error"]["code"] == "not_found"


def test_seeded_demo_fixture_contract(tmp_path: Path) -> None:
    app = create_app(_make_settings(tmp_path), start_worker=False)
    with TestClient(app) as client:
        assert _login(client, "coach@courtlab.local").status_code == 200

        result_res = client.get("/api/jobs/demo-job-01/result")
        assert result_res.status_code == 200
        parsed = Result.model_validate(result_res.json())

        scenes_by_id = {scene.id: scene for scene in parsed.scenes}
        assert "scene-01" in scenes_by_id
        assert "scene-02" in scenes_by_id

        scene_1 = scenes_by_id["scene-01"]
        assert scene_1.review_state == "ready"
        assert all(frame.metrics is not None for frame in scene_1.frames)

        scene_2 = scenes_by_id["scene-02"]
        assert scene_2.review_state == "review_required"
        assert scene_2.issues == ["missing_players"]
        assert all(frame.metrics is None for frame in scene_2.frames)

        notes_res = client.get("/api/jobs/demo-job-01/notes")
        assert notes_res.status_code == 200
        items = notes_res.json()["items"]
        demo_notes = [n for n in items if n["id"] == "demo-note-01"]
        assert len(demo_notes) == 1
        assert demo_notes[0]["scene_id"] == "scene-01"
        assert demo_notes[0]["t_ms"] == 400


def test_upload_validation(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path, max_upload_bytes=1024)
    app = create_app(settings, start_worker=False)
    with TestClient(app) as client:
        assert _login(client, "coach@courtlab.local").status_code == 200

        # Missing video
        missing_res = client.post("/api/jobs", data={"title": "영상 없음"})
        assert missing_res.status_code == 400
        assert missing_res.json()["error"]["code"] == "invalid_request"

        # Title > 120 chars
        long_title_res = client.post(
            "/api/jobs",
            data={"title": "a" * 121},
            files={"video": ("clip.mp4", b"\x00\x00\x00\x18ftypisom" + b"\x00" * 32, "video/mp4")},
        )
        assert long_title_res.status_code == 400
        assert long_title_res.json()["error"]["code"] == "invalid_request"

        # Non-MP4 content type
        text_res = client.post(
            "/api/jobs",
            data={"title": "텍스트 파일"},
            files={"video": ("notes.txt", b"hello world", "text/plain")},
        )
        assert text_res.status_code == 415
        assert text_res.json()["error"]["code"] == "unsupported_media"

        # Random non-ftyp bytes with video/mp4 content type
        bad_bytes_res = client.post(
            "/api/jobs",
            data={"title": "잘못된 바이트"},
            files={"video": ("fake.mp4", b"not-an-mp4-container-at-all", "video/mp4")},
        )
        assert bad_bytes_res.status_code == 415
        assert bad_bytes_res.json()["error"]["code"] == "unsupported_media"

        # File exceeding max_upload_bytes (1024)
        oversize_payload = b"\x00\x00\x00\x18ftypisom" + (b"\x00" * 2048)
        oversize_res = client.post(
            "/api/jobs",
            data={"title": "대용량"},
            files={"video": ("big.mp4", oversize_payload, "video/mp4")},
        )
        assert oversize_res.status_code == 413
        assert oversize_res.json()["error"]["code"] == "file_too_large"

        videos_dir = settings.storage_dir / "videos"
        assert list(videos_dir.glob("*")) == []


def test_real_mp4_upload_worker_range_streaming_and_notes(tmp_path: Path) -> None:
    mp4_path = tmp_path / "sample.mp4"
    mp4_bytes = _generate_mp4(mp4_path, duration_sec=2.4)

    app = create_app(_make_settings(tmp_path), start_worker=False)
    with TestClient(app) as client_a, TestClient(app) as client_b:
        assert _login(client_a, "coach@courtlab.local").status_code == 200
        assert _login(client_b, "coach-b@courtlab.local").status_code == 200

        upload_res = client_a.post(
            "/api/jobs",
            data={"title": "실제 MP4 테스트"},
            files={"video": ("sample.mp4", mp4_bytes, "video/mp4")},
        )
        assert upload_res.status_code == 202
        job = upload_res.json()
        job_id = job["id"]
        assert upload_res.headers["Location"] == f"/api/jobs/{job_id}"
        assert job["state"] == "queued"
        assert job["result_available"] is False

        # Before worker runs: result & notes creation return 409 result_pending
        pending_result = client_a.get(f"/api/jobs/{job_id}/result")
        assert pending_result.status_code == 409
        assert pending_result.json()["error"]["code"] == "result_pending"

        pending_note = client_a.post(
            f"/api/jobs/{job_id}/notes",
            json={"scene_id": "scene-01", "t_ms": 200, "text": "대기 중 메모"},
        )
        assert pending_note.status_code == 409
        assert pending_note.json()["error"]["code"] == "result_pending"

        # Process synchronously
        app.state.worker.process_sync(job_id)

        job_after = client_a.get(f"/api/jobs/{job_id}")
        assert job_after.status_code == 200
        assert job_after.json()["state"] == "ready"
        assert job_after.json()["result_available"] is True

        result_res = client_a.get(f"/api/jobs/{job_id}/result")
        assert result_res.status_code == 200
        result = Result.model_validate(result_res.json())
        assert result.clip.playback_url == f"/api/jobs/{job_id}/video"
        assert result.sampling.interval_ms == 200
        assert len(result.scenes) == 2
        assert result.scenes[0].review_state == "ready"
        assert result.scenes[1].review_state == "review_required"

        # Range 206 streaming
        range_res = client_a.get(
            f"/api/jobs/{job_id}/video",
            headers={"Range": "bytes=0-1023"},
        )
        assert range_res.status_code == 206
        assert range_res.headers["Accept-Ranges"] == "bytes"
        assert range_res.headers["Content-Range"] == f"bytes 0-1023/{len(mp4_bytes)}"
        assert len(range_res.content) == 1024
        assert range_res.content == mp4_bytes[:1024]

        # Invalid range -> 416
        bad_range = client_a.get(
            f"/api/jobs/{job_id}/video",
            headers={"Range": f"bytes={len(mp4_bytes) + 100}-{len(mp4_bytes) + 200}"},
        )
        assert bad_range.status_code == 416

        # Ownership isolation on uploaded video
        other_video = client_b.get(f"/api/jobs/{job_id}/video")
        assert other_video.status_code == 404
        assert other_video.json()["error"]["code"] == "not_found"

        # Notes persistence & validation
        scene_1 = result.scenes[0]
        note_1 = client_a.post(
            f"/api/jobs/{job_id}/notes",
            json={"scene_id": scene_1.id, "t_ms": scene_1.start_ms, "text": "첫 번째 메모"},
        )
        assert note_1.status_code == 201
        note_2 = client_a.post(
            f"/api/jobs/{job_id}/notes",
            json={"scene_id": scene_1.id, "t_ms": scene_1.start_ms + 200, "text": "두 번째 메모"},
        )
        assert note_2.status_code == 201

        # Invalid note cases -> 400 invalid_request
        for bad_payload in [
            {"scene_id": scene_1.id, "t_ms": scene_1.end_ms, "text": "경계값 초과"},
            {"scene_id": scene_1.id, "t_ms": -1, "text": "음수 시간"},
            {"scene_id": "scene-99", "t_ms": 0, "text": "없는 장면"},
            {"scene_id": scene_1.id, "t_ms": 0, "text": "   "},
        ]:
            bad_note = client_a.post(f"/api/jobs/{job_id}/notes", json=bad_payload)
            assert bad_note.status_code == 400
            assert bad_note.json()["error"]["code"] == "invalid_request"

        notes_list = client_a.get(f"/api/jobs/{job_id}/notes")
        assert notes_list.status_code == 200
        items = notes_list.json()["items"]
        assert [item["text"] for item in items] == ["첫 번째 메모", "두 번째 메모"]
        assert items[0]["created_at"] <= items[1]["created_at"]


def test_corrupt_mp4_and_duration_limit_failure(tmp_path: Path) -> None:
    # 1. Corrupt MP4 with ftyp header
    app = create_app(_make_settings(tmp_path / "corrupt"), start_worker=False)
    with TestClient(app) as client:
        assert _login(client, "coach@courtlab.local").status_code == 200
        fake_ftyp = b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2" + (b"\xff" * 64)
        res = client.post(
            "/api/jobs",
            data={"title": "손상된 영상"},
            files={"video": ("corrupt.mp4", fake_ftyp, "video/mp4")},
        )
        assert res.status_code == 202
        job_id = res.json()["id"]

        app.state.worker.process_sync(job_id)

        job_res = client.get(f"/api/jobs/{job_id}")
        assert job_res.status_code == 200
        job_data = job_res.json()
        assert job_data["state"] == "failed"
        assert job_data["error"]["code"] == "unprocessable_video"

        result_res = client.get(f"/api/jobs/{job_id}/result")
        assert result_res.status_code == 409
        assert result_res.json()["error"]["code"] == "no_result"

    # 2. Valid 2s MP4 exceeding max_duration_ms=1000
    mp4_bytes = _generate_mp4(tmp_path / "two_sec.mp4", duration_sec=2.0)
    app_short = create_app(
        _make_settings(tmp_path / "duration", max_duration_ms=1000),
        start_worker=False,
    )
    with TestClient(app_short) as client:
        assert _login(client, "coach@courtlab.local").status_code == 200
        res = client.post(
            "/api/jobs",
            data={"title": "길이 초과 영상"},
            files={"video": ("two_sec.mp4", mp4_bytes, "video/mp4")},
        )
        assert res.status_code == 202
        job_id = res.json()["id"]

        app_short.state.worker.process_sync(job_id)

        job_res = client.get(f"/api/jobs/{job_id}")
        assert job_res.status_code == 200
        job_data = job_res.json()
        assert job_data["state"] == "failed"
        assert job_data["error"]["code"] == "unprocessable_video"

        result_res = client.get(f"/api/jobs/{job_id}/result")
        assert result_res.status_code == 409
        assert result_res.json()["error"]["code"] == "no_result"


def _demo_summary(demo_id: str) -> dict:
    return {
        "id": demo_id,
        "title": "데모 경기",
        "matchup": "AAA @ BBB",
        "game_date": "2016-01-01",
        "quarter_label": "1쿼터",
        "summary": "테스트용 데모입니다.",
        "highlight_tag": "속공",
        "data_source": "nba_sportvu_demo",
        "source_attribution": "테스트 데이터",
        "duration_ms": 2400,
        "scene_count": 2,
        "note_count": 0,
        "has_video": False,
    }


def _write_demo(demo_dir: Path, demo_id: str, *, wrap_notes: bool = False) -> None:
    entry_dir = demo_dir / demo_id
    entry_dir.mkdir(parents=True)
    result = _build_mock_result(demo_id, "데모 경기", 2400)
    result["data_source"] = "nba_sportvu_demo"
    result["pipeline_meta"]["ball_status"] = "verified"
    for scene in result["scenes"]:
        for frame in scene["frames"]:
            frame["ball_xy_m"] = [1.5, -2.0]
    notes = [
        {
            "id": "note-01",
            "job_id": demo_id,
            "scene_id": "scene-01",
            "t_ms": 200,
            "text": "데모 메모",
            "created_at": "2026-01-01T00:00:00Z",
        }
    ]
    (entry_dir / "result.json").write_text(json.dumps(result), encoding="utf-8")
    (entry_dir / "notes.json").write_text(
        json.dumps({"items": notes} if wrap_notes else notes), encoding="utf-8"
    )


def test_public_demos_without_auth_and_range_streaming(tmp_path: Path) -> None:
    demo_dir = tmp_path / "demos"
    _write_demo(demo_dir, "demo-a")
    _write_demo(demo_dir, "demo-b", wrap_notes=True)
    (demo_dir / "catalog.json").write_text(
        json.dumps([_demo_summary("demo-a"), _demo_summary("demo-b")]),
        encoding="utf-8",
    )
    videos_dir = demo_dir / "videos"
    videos_dir.mkdir()
    mp4_bytes = _generate_mp4(videos_dir / "demo-a.mp4")
    # Files that must never be served: uncatalogued, and a symlink escaping the base.
    (videos_dir / "stray.mp4").write_bytes(mp4_bytes)
    outside = tmp_path / "outside.mp4"
    outside.write_bytes(mp4_bytes)
    (videos_dir / "demo-b.mp4").symlink_to(outside)

    settings = _make_settings(
        tmp_path, demo_dir=demo_dir, allow_unrestricted_demos=True
    )
    app = create_app(settings, start_worker=False)
    with TestClient(app) as client:
        listing = client.get("/api/demos")
        assert listing.status_code == 200
        items = {item["id"]: item for item in listing.json()["items"]}
        assert list(items) == ["demo-a", "demo-b"]
        assert items["demo-a"]["has_video"] is True
        assert items["demo-b"]["has_video"] is False
        assert all(item["note_count"] == 1 for item in items.values())
        assert client.get("/api/health").json()["demo_count"] == 2

        result_res = client.get("/api/demos/demo-a/result")
        assert result_res.status_code == 200
        result = Result.model_validate(result_res.json())
        assert result.clip.playback_url == "/api/demos/demo-a/video"
        assert result.scenes[0].frames[0].ball_xy_m == (1.5, -2.0)
        assert result.pipeline_meta is not None
        assert result.pipeline_meta.ball_status == "verified"

        no_video = client.get("/api/demos/demo-b/result")
        assert no_video.status_code == 200
        assert no_video.json()["clip"]["playback_url"] is None

        for demo_id in ("demo-a", "demo-b"):
            notes_res = client.get(f"/api/demos/{demo_id}/notes")
            assert notes_res.status_code == 200
            assert [n["text"] for n in notes_res.json()["items"]] == ["데모 메모"]

        full = client.get("/api/demos/demo-a/video")
        assert full.status_code == 200
        assert full.content == mp4_bytes
        assert full.headers["Cache-Control"] == "public, max-age=3600"

        partial = client.get(
            "/api/demos/demo-a/video", headers={"Range": "bytes=0-99"}
        )
        assert partial.status_code == 206
        assert partial.headers["Content-Range"] == f"bytes 0-99/{len(mp4_bytes)}"
        assert partial.headers["Cache-Control"] == "public, max-age=3600"
        assert partial.content == mp4_bytes[:100]

        missing_video = client.get("/api/demos/demo-b/video")
        assert missing_video.status_code == 404
        assert missing_video.json()["error"] == {
            "code": "not_found",
            "message": "데모 영상을 찾을 수 없습니다.",
        }

        for demo_id in ("unknown", "stray", "bad.id", "a" * 65, "..%2Fdemo-a"):
            for resource in ("result", "notes", "video"):
                res = client.get(f"/api/demos/{demo_id}/{resource}")
                assert res.status_code == 404, f"{demo_id}/{resource}"
                assert res.json()["error"]["code"] == "not_found"

        # Demos are read-only, and private job routes still need a login.
        assert client.post("/api/demos", json={}).status_code == 405
        for path in ("/api/jobs", "/api/jobs/demo-job-01/video"):
            private = client.get(path)
            assert private.status_code == 401
            assert private.json()["error"]["code"] == "unauthenticated"


def test_demo_catalog_missing_or_invalid_entries(tmp_path: Path) -> None:
    demo_dir = tmp_path / "demos"
    settings = _make_settings(
        tmp_path, demo_dir=demo_dir, allow_unrestricted_demos=True
    )
    app = create_app(settings, start_worker=False)
    with TestClient(app) as client:
        assert client.get("/api/demos").json() == {"items": []}

    _write_demo(demo_dir, "good")
    (demo_dir / "catalog.json").write_text(
        json.dumps([_demo_summary("../bad"), _demo_summary("absent"), _demo_summary("good")]),
        encoding="utf-8",
    )
    app = create_app(settings, start_worker=False)
    with TestClient(app) as client:
        assert [d["id"] for d in client.get("/api/demos").json()["items"]] == ["good"]


@pytest.mark.parametrize("post_link", [False, True])
def test_health_wm09_metadata_and_upload_pipeline_meta(
    tmp_path: Path, post_link: bool
) -> None:
    mp4_bytes = _generate_mp4(tmp_path / "sample.mp4")
    settings = _make_settings(
        tmp_path, demo_dir=tmp_path / "no-demos", wm09_post_link=post_link
    )
    app = create_app(settings, start_worker=False)
    with TestClient(app) as client:
        assert client.get("/api/health").json() == {
            "status": "ok",
            "worker_mode": "mock",
            "pipeline_baseline": "wm09-service-default",
            "wm09_post_link": post_link,
            "demo_count": 0,
        }

        assert _login(client, "coach@courtlab.local").status_code == 200
        upload = client.post(
            "/api/jobs",
            data={"title": "WM-09 업로드"},
            files={"video": ("sample.mp4", mp4_bytes, "video/mp4")},
        )
        assert upload.status_code == 202
        job_id = upload.json()["id"]
        app.state.worker.process_sync(job_id)

        result_res = client.get(f"/api/jobs/{job_id}/result")
        assert result_res.status_code == 200
        result = result_res.json()
        assert result["pipeline_meta"]["baseline_version"] == "wm09-service-default"
        assert result["pipeline_meta"]["ball_status"] == "unverified_hidden"
        assert result["pipeline_meta"]["post_link_applied"] is False
        frames = [frame for scene in result["scenes"] for frame in scene["frames"]]
        assert frames
        assert all(frame["ball_xy_m"] is None for frame in frames)

        video = client.get(f"/api/jobs/{job_id}/video")
        assert video.headers["Cache-Control"] == "private, max-age=300"


@pytest.mark.parametrize("post_link", [False, True])
@pytest.mark.parametrize("template_args", ["", " {post_link} {video} {output}"])
def test_external_command_post_link_and_default_meta(
    tmp_path: Path, post_link: bool, template_args: str
) -> None:
    # The fake worker echoes its argv and env so we can inspect the invocation.
    script = tmp_path / "fake_worker.py"
    script.write_text(
        "import json, os, sys\n"
        "with open(sys.argv[-1], 'w') as fh:\n"
        "    json.dump({'argv': sys.argv[1:],"
        " 'env': os.environ['COURTLAB_WM09_POST_LINK']}, fh)\n",
        encoding="utf-8",
    )
    command = shlex.join([sys.executable, str(script)]) + template_args
    settings = _make_settings(
        tmp_path,
        demo_dir=tmp_path / "no-demos",
        worker_mode="command",
        worker_command=command,
        wm09_post_link=post_link,
    )
    app = create_app(settings, start_worker=False)
    data = app.state.worker._run_external_command(tmp_path / "clip.mp4")

    assert data["env"] == ("1" if post_link else "0")
    assert data["argv"].count("--post-link") == int(post_link)
    assert "" not in data["argv"]
    assert str(tmp_path / "clip.mp4") in data["argv"]
    assert data["pipeline_meta"]["baseline_version"] == "wm09-service-default"
    assert data["pipeline_meta"]["post_link_applied"] is False
    assert data["pipeline_meta"]["ball_status"] == "unverified_hidden"


@pytest.mark.parametrize(
    ("ball_status", "expected_ball"),
    [
        (None, None),  # The command omits pipeline_meta entirely.
        ("unverified_hidden", None),
        ("not_available", None),
        ("verified", [1.0, 2.0]),
    ],
)
def test_external_command_unverified_ball_is_cleared(
    tmp_path: Path, ball_status: str | None, expected_ball: list[float] | None
) -> None:
    payload = _build_mock_result("external", "외부 결과", 2400)
    for scene in payload["scenes"]:
        for frame in scene["frames"]:
            frame["ball_xy_m"] = [1.0, 2.0]
    if ball_status is None:
        del payload["pipeline_meta"]
    else:
        payload["pipeline_meta"]["ball_status"] = ball_status
        payload["pipeline_meta"]["post_link_applied"] = True
    payload_path = tmp_path / "payload.json"
    payload_path.write_text(json.dumps(payload), encoding="utf-8")
    script = tmp_path / "fake_worker.py"
    script.write_text(
        "import shutil, sys\nshutil.copyfile(sys.argv[1], sys.argv[-1])\n",
        encoding="utf-8",
    )
    settings = _make_settings(
        tmp_path,
        demo_dir=tmp_path / "no-demos",
        worker_mode="command",
        worker_command=shlex.join([sys.executable, str(script), str(payload_path)]),
    )
    app = create_app(settings, start_worker=False)
    with TestClient(app) as client:
        assert _login(client, "coach@courtlab.local").status_code == 200
        upload = client.post(
            "/api/jobs",
            files={
                "video": ("a.mp4", _generate_mp4(tmp_path / "a.mp4"), "video/mp4")
            },
        )
        job_id = upload.json()["id"]
        app.state.worker.process_sync(job_id)
        assert client.get(f"/api/jobs/{job_id}").json()["state"] == "ready"

    # Check what was persisted, not just what the API returns.
    job = app.state.db.get_job_internal(job_id)
    saved = app.state.storage.load_result_json(job["result_key"])
    frames = [frame for scene in saved["scenes"] for frame in scene["frames"]]
    assert len(saved["scenes"]) == 2
    assert all(frame["ball_xy_m"] == expected_ball for frame in frames)
    # An explicit report from the command is preserved.
    assert saved["pipeline_meta"]["post_link_applied"] is (ball_status is not None)


@pytest.mark.parametrize("linked_dir", ["videos", "demo-a"])
def test_demo_video_symlinked_directory_is_rejected(
    tmp_path: Path, linked_dir: str
) -> None:
    demo_dir = tmp_path / "demos"
    _write_demo(demo_dir, "demo-a")
    (demo_dir / "catalog.json").write_text(
        json.dumps([_demo_summary("demo-a")]), encoding="utf-8"
    )
    outside = tmp_path / "outside"
    if linked_dir == "demo-a":
        (demo_dir / "demo-a").rename(outside)
    else:
        outside.mkdir()
    (outside / "demo-a.mp4").write_bytes(b"private")
    (outside / "video.mp4").write_bytes(b"private")
    (demo_dir / linked_dir).symlink_to(outside, target_is_directory=True)

    settings = _make_settings(
        tmp_path, demo_dir=demo_dir, allow_unrestricted_demos=True
    )
    app = create_app(settings, start_worker=False)
    assert app.state.demos.resolve_video_path("demo-a") is None
    with TestClient(app) as client:
        assert client.get("/api/demos").json()["items"][0]["has_video"] is False
        assert client.get("/api/demos/demo-a/video").status_code == 404

    # The explicitly configured videos directory is its own trusted root.
    trusted = create_app(
        _make_settings(
            tmp_path,
            demo_dir=demo_dir,
            demo_videos_dir=outside,
            allow_unrestricted_demos=True,
        ),
        start_worker=False,
    )
    assert trusted.state.demos.resolve_video_path("demo-a") is not None
