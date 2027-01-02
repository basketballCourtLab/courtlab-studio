from __future__ import annotations

import json
import math
import re

import pytest
from app import schemas
from app.config import REPO_ROOT, Settings
from app.tactics_geometry import (
    compute_extended_frame_metrics,
    convex_hull_area_m2,
    find_consecutive_valid_windows,
)

OPENAPI_PATH = REPO_ROOT / "contracts" / "prototype_openapi.json"
TS_TYPES_PATH = REPO_ROOT / "frontend" / "src" / "types" / "api.ts"

ATTACK = [(0, 0), (4, 0), (4, 3), (0, 3), (2, 1)]
DEFENSE = [(x + 1, y) for x, y in ATTACK]


def _positions() -> list[dict]:
    return [
        {"player_id": f"p{i}", "xy_m": list(xy)} for i, xy in enumerate(ATTACK + DEFENSE)
    ]


def _frames(count: int) -> list[dict]:
    return [
        {
            "t_ms": i * 200,
            "review_state": "ready",
            "metrics": {},
            "positions": _positions(),
        }
        for i in range(count)
    ]


def test_new_settings_default_off_and_clamped(monkeypatch) -> None:
    for name in ("WM18_TACTICS", "QUARTER_MODE", "QUARTER_REAL_INFERENCE"):
        monkeypatch.delenv(f"COURTLAB_{name}_ENABLED", raising=False)
    monkeypatch.setenv("COURTLAB_QUARTER_OVERLAP_MS", "9000")
    monkeypatch.setenv("COURTLAB_QUARTER_MAX_CONCURRENCY", "0")
    settings = Settings.from_env()
    assert not settings.wm18_tactics_enabled
    assert not settings.quarter_mode_enabled
    assert not settings.quarter_real_inference_enabled
    assert settings.quarter_overlap_ms == 2000
    assert settings.quarter_max_concurrency == 1
    monkeypatch.setenv("COURTLAB_QUARTER_OVERLAP_MS", "-1")
    monkeypatch.setenv("COURTLAB_QUARTER_MODE_ENABLED", "true")
    settings = Settings.from_env()
    assert settings.quarter_overlap_ms == 0
    assert settings.quarter_mode_enabled


def test_convex_hull_area() -> None:
    assert convex_hull_area_m2(ATTACK) == 12.0
    assert convex_hull_area_m2([(0, 0), (1, 1), (2, 2), (3, 3)]) == 0.0
    assert convex_hull_area_m2([(0, 0), (0, 0), (1, 1)]) == 0.0
    assert convex_hull_area_m2([]) == 0.0


def test_extended_metrics_values_and_schema() -> None:
    metrics = compute_extended_frame_metrics(_positions())
    assert metrics is not None
    assert metrics["attack_width_m"] == 3.0
    assert metrics["attack_length_m"] == 4.0
    assert metrics["defense_area_m2"] == 12.0
    # Four sides, two diagonals, and four centre-to-corner distances.
    expected = (14 + 10 + 2 * math.sqrt(5) + 2 * math.sqrt(8)) / 10
    assert metrics["attack_mean_teammate_distance_m"] == round(expected, 3)
    assert metrics["player_nearest_opponent_m"]["p0"] == 1.0
    assert len(metrics["player_nearest_opponent_m"]) == 10
    assert schemas.FrameMetrics.model_validate(metrics).model_dump() == metrics


def test_legacy_metrics_serialize_unchanged() -> None:
    legacy = {
        "attack_width_m": 3.0,
        "defense_width_m": 0.0,
        "attack_mean_nearest_defender_m": 1.0,
    }
    assert schemas.FrameMetrics.model_validate(legacy).model_dump() == legacy
    response_schema = schemas.FrameMetrics.model_json_schema(mode="serialization")
    assert set(response_schema["properties"]) == set(schemas.FrameMetrics.model_fields)


def test_extended_metrics_use_player_roles() -> None:
    players = [
        {"id": f"p{i}", "role": "defense" if i < 5 else "attack"} for i in range(10)
    ]
    positions = _positions()
    positions[0]["xy_m"] = [-4, 0]
    swapped = compute_extended_frame_metrics(positions, players)
    assert swapped["defense_length_m"] == 8.0
    assert swapped["attack_length_m"] == 4.0
    players[0]["role"] = "attack"
    assert compute_extended_frame_metrics(positions, players) is None


@pytest.mark.parametrize(
    "xy", [None, [14.01, 0], [0, -7.51], [math.nan, 0], [math.inf, 0]]
)
def test_incomplete_frames_have_no_metrics(xy) -> None:
    positions = _positions()
    positions[3]["xy_m"] = xy
    assert compute_extended_frame_metrics(positions) is None
    assert compute_extended_frame_metrics(_positions()[:9]) is None


def test_consecutive_windows() -> None:
    assert find_consecutive_valid_windows(_frames(12)) == []
    assert find_consecutive_valid_windows(_frames(13)) == [6]
    assert find_consecutive_valid_windows(_frames(15)) == [6, 7, 8]

    gap = _frames(26)
    for frame in gap[13:]:
        frame["t_ms"] += 200
    assert find_consecutive_valid_windows(gap) == [6, 19]

    for key, value in (
        ("review_state", "review_required"),
        ("metrics", None),
        ("positions", _positions()[:9]),
    ):
        broken = _frames(14)
        broken[0][key] = value
        assert find_consecutive_valid_windows(broken) == [7]


def test_quarter_frame_accepts_canonical_time() -> None:
    frame = {
        "t_ms": 1_800_000,
        "review_state": "review_required",
        "issues": [],
        "positions": _positions(),
        "metrics": None,
    }
    schemas.QuarterFrame.model_validate({**frame, "chunk_index": 59})
    with pytest.raises(ValueError):
        schemas.Frame.model_validate(frame)


def test_openapi_and_typescript_fields_match_schemas() -> None:
    components = json.loads(OPENAPI_PATH.read_text(encoding="utf-8"))["components"][
        "schemas"
    ]
    source = TS_TYPES_PATH.read_text(encoding="utf-8")
    interfaces = {
        name: (parent, dict(re.findall(r"^  (\w+)(\??):", body, re.MULTILINE)))
        for name, parent, body in re.findall(
            r"^export interface (\w+)(?: extends (\w+))? \{\n(.*?)^\}",
            source,
            re.MULTILINE | re.DOTALL,
        )
    }
    checked = 0
    for name, contract in components.items():
        model = getattr(schemas, name, None)
        if not isinstance(model, type) or name == "ErrorDetails":
            continue
        generated = model.model_json_schema()
        required = set(generated.get("required", []))
        assert set(contract["properties"]) == set(generated["properties"]), name
        assert set(contract.get("required", [])) == required, name
        parent, fields = interfaces[name]
        if parent:
            fields = interfaces[parent][1] | fields
        assert set(fields) == set(generated["properties"]), name
        # Some older interfaces also mark defaulted fields as always present.
        assert required <= {f for f, mark in fields.items() if not mark}, name
        checked += 1
    assert checked >= 25
