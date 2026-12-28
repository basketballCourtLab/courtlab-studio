import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

from app.main import create_app  # noqa: E402
from app.store import Store, anchor_similarity  # noqa: E402

SAMPLE = BACKEND.parent / "data" / "sample_scenes.json"


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(Store(SAMPLE, tmp_path / "reviews.json")))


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
