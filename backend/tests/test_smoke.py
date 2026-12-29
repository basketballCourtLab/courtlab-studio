import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

from app.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402
from app.store import Store, anchor_similarity  # noqa: E402

SAMPLE = BACKEND.parent / "data" / "sample_scenes.json"


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(Store(SAMPLE, tmp_path / "reviews.json")))


def limited_client(tmp_path, **limits):
    return TestClient(create_app(Store(SAMPLE, tmp_path / "reviews.json", Settings(**limits))))


def minimal_scene():
    """CONTRACT v1 minimum, video style: one anchor frame with one occluded defender."""
    frame = [[float(i), float(i % 5)] for i in range(9)] + [None]
    return {"id": "video/1", "action": None, "actual": [frame], "paths": [[frame] * 5] * 3}


def test_scenes_and_stats(client):
    health = client.get("/api/health")
    assert health.json()["scene_count"] == 12
    assert float(health.headers["X-Process-Time-Ms"]) >= 0

    listing = client.get("/api/scenes", params={"action": "drive", "sort_by": "openness"}).json()
    assert listing["total"] == 4
    scene_id = listing["items"][0]["id"]
    assert "/" in scene_id

    detail = client.get(f"/api/scenes/{scene_id}").json()
    assert detail["id"] == scene_id
    assert len(detail["frame_metrics"]["actual_metrics"]) == 6
    assert len(detail["frame_metrics"]["path_metrics"]["pass"]) == 5

    similar = client.get(f"/api/scenes/{scene_id}/similar").json()
    assert similar["query_scene_id"] == scene_id
    assert len(similar["matches"]) == 3

    stats = client.get("/api/stats/summary").json()
    assert stats["total_scenes"] == sum(a["count"] for a in stats["by_action"]) == 12
    assert client.get("/api/stats/events").json()["total"] == 12
    assert client.get("/api/scenes/unknown/id").status_code == 404


def test_similarity_compares_opposite_hoops_by_rotation(client):
    """Attacking the other hoop is a 180-degree rotation; a mirror swaps left and right and is another play."""

    def transformed(scene, sx, sy):
        anchor = [p and (sx * p[0], sy * p[1]) for p in scene.actual[0]]
        return scene.model_copy(update={"actual": [anchor, *scene.actual[1:]]})

    for scene in client.app.state.store.scenes.values():
        assert anchor_similarity(scene, transformed(scene, -1, -1)) == 1.0
        assert anchor_similarity(scene, transformed(scene, -1, 1)) < 1.0


def test_jobs(client):
    def post(payload):
        return client.post("/api/jobs", json={"source_type": "video_json", "payload": payload})

    job = post({"version": 1, "scenes": [minimal_scene()]}).json()
    assert job["status"] == "completed"
    params = {"job_id": job["job_id"]}
    assert client.get(f"/api/jobs/{job['job_id']}").json()["scene_ids"] == ["video/1"]
    detail = client.get("/api/scenes/video/1", params=params).json()
    assert detail["actual"][0][9] is None
    assert detail["frame_metrics"]["actual_metrics"][0]["missing_count"] == 1
    assert len(client.get("/api/scenes/video/1/similar", params=params).json()["matches"]) == 3
    assert client.get("/api/stats/summary", params=params).json()["unlabeled_action_count"] == 1

    assert post({"version": 1, "scenes": []}).json()["status"] == "review_pending"
    assert post({"version": 2, "scenes": []}).status_code == 422
    assert post({"version": 1, "scenes": [{**minimal_scene(), "paths": []}]}).status_code == 422


def test_reviews(client):
    body = {"scene_id": "a/b/1", "mode": "drive", "compare_mode": "pass", "step": 3, "note": "약사이드 여유"}
    review = client.post("/api/reviews", json=body).json()
    exported = client.get("/api/reviews/export")
    assert "review.json" in exported.headers["Content-Disposition"]
    core = {"id": "a/b/1", "mode": "drive", "step": 3, "note": "약사이드 여유"}
    assert core.items() <= exported.json()[0].items()

    reloaded = Store(SAMPLE, client.app.state.store.reviews_file)
    assert [r.id for r in reloaded.list_reviews()] == [review["id"]]
    assert client.delete(f"/api/reviews/{review['id']}").status_code == 204
    assert client.get("/api/reviews").json() == []


def test_upload_limit(tmp_path):
    client = limited_client(tmp_path, max_upload_bytes=2000)
    small = {"source_type": "video_json", "payload": {"version": 1, "scenes": []}}
    assert client.post("/api/jobs", json=small).status_code == 201
    assert client.post("/api/jobs", content=b"x" * 2001).status_code == 413
    # A generator is sent chunked, without Content-Length.
    assert client.post("/api/jobs", content=(b"x" * 500 for _ in range(5))).status_code == 413
    assert client.get("/api/health").json()["job_count"] == 1


def test_oldest_job_is_evicted(tmp_path):
    client = limited_client(tmp_path, max_jobs=2)
    body = {"source_type": "video_json", "payload": {"version": 1, "scenes": []}}
    ids = [client.post("/api/jobs", json=body).json()["job_id"] for _ in range(3)]
    assert [job["job_id"] for job in client.get("/api/jobs").json()] == [ids[2], ids[1]]
    assert client.get(f"/api/jobs/{ids[0]}").status_code == 404


def test_review_cap(tmp_path):
    client = limited_client(tmp_path, max_reviews=1)
    body = {"scene_id": "a/b/1", "mode": "drive", "step": 0}
    first = client.post("/api/reviews", json=body).json()
    full = client.post("/api/reviews", json=body)
    assert full.status_code == 429 and "limit" in full.json()["detail"]
    assert client.delete(f"/api/reviews/{first['id']}").status_code == 204
    assert client.post("/api/reviews", json=body).status_code == 201
    assert client.post("/api/reviews", json={**body, "note": "x" * 300_000}).status_code == 413


def test_read_only(tmp_path, client):
    assert client.get("/api/health").json()["read_only"] is False
    locked = limited_client(tmp_path, read_only=True)
    assert locked.get("/api/health").json()["read_only"] is True
    assert locked.post("/api/jobs", json={}).status_code == 403
    assert locked.post("/api/reviews", json={}).status_code == 403
    assert locked.delete("/api/reviews/any").status_code == 403
    assert locked.get("/api/scenes").status_code == 200


def test_settings_from_env(tmp_path, monkeypatch):
    monkeypatch.setenv("COURTLAB_READ_ONLY", "true")
    monkeypatch.setenv("COURTLAB_MAX_JOBS", "")
    monkeypatch.setenv("COURTLAB_ALLOWED_ORIGINS", "https://play.example.com/, ")
    settings = Settings.from_env()
    assert settings == Settings(read_only=True, allowed_origins=("https://play.example.com",))

    client = TestClient(create_app(Store(SAMPLE, tmp_path / "reviews.json", settings)))

    def allowed(origin):
        return client.get("/api/health", headers={"Origin": origin}).headers.get("Access-Control-Allow-Origin")

    assert allowed("https://play.example.com") and allowed("http://localhost:5173")
    assert allowed("https://evil.example.com") is None

    monkeypatch.setenv("COURTLAB_MAX_JOBS", "many")
    with pytest.raises(ValueError, match="COURTLAB_MAX_JOBS"):
        Settings.from_env()
