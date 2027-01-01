from __future__ import annotations

import importlib.util
import json
import re
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import REPO_ROOT, Settings
from app.demos import PUBLIC_DEMO_ALLOWED_SOURCES, DemoRepository
from app.main import create_app
from app.schemas import DemoListResponse, PublicDemoAllowlist, Result
from app.worker import _clear_unverified_ball, _compute_metrics

DEMO_DIR = REPO_ROOT / "data" / "demos"
CURATED_IDS = [
    "curated-pick-and-roll",
    "curated-weakside-kickout",
    "curated-transition-split",
]
NBA_ID = "nba-2016-gsw-cle"


def _read(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _write(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")


def _allowlist(ids: list[str], **overrides: object) -> dict:
    return {
        "schema_version": 1,
        "allow_unconfirmed_third_party_assets": False,
        "allowed_demo_ids": ids,
        "excluded_training_sources": ["nba_sportvu_raw"],
        **overrides,
    }


def _add_demo(
    demo_dir: Path,
    demo_id: str,
    *,
    catalog_source: str = "fictional_curated_demo",
    result_source: str = "fictional_curated_demo",
) -> None:
    summary = _read(DEMO_DIR / "catalog.json")["items"][0]
    result = _read(DEMO_DIR / CURATED_IDS[0] / "result.json")
    summary.update(id=demo_id, data_source=catalog_source)
    result.update(job_id=demo_id, data_source=result_source)
    _write(demo_dir / demo_id / "result.json", result)

    catalog_path = demo_dir / "catalog.json"
    catalog = _read(catalog_path) if catalog_path.exists() else {"items": []}
    catalog["items"].append(summary)
    _write(catalog_path, catalog)


def _ids(repo: DemoRepository) -> list[str]:
    return [demo.id for demo in repo.list_demos()]


def test_shipped_catalog_serves_only_curated_fictional_demos() -> None:
    allowlist = PublicDemoAllowlist.model_validate(
        _read(DEMO_DIR / "public_allowlist.json")
    )
    catalog = DemoListResponse.model_validate(_read(DEMO_DIR / "catalog.json"))
    assert allowlist.allow_unconfirmed_third_party_assets is False
    assert allowlist.allowed_demo_ids == CURATED_IDS
    assert [item.id for item in catalog.items] == CURATED_IDS

    repo = DemoRepository(DEMO_DIR)
    assert _ids(repo) == CURATED_IDS
    assert repo.get_result(NBA_ID) is None
    for summary in repo.list_demos():
        assert summary.data_source == "fictional_curated_demo"
        assert summary.has_video is False
        assert summary.note_count in (2, 3)


@pytest.mark.parametrize("demo_id", CURATED_IDS)
def test_curated_demo_contents(demo_id: str) -> None:
    repo = DemoRepository(DEMO_DIR)
    result = repo.get_result(demo_id)
    assert result is not None
    assert result.data_source == "fictional_curated_demo"
    assert result.clip.playback_url is None
    assert result.pipeline_meta is not None
    assert result.pipeline_meta.ball_status == "verified"
    assert [p.role for p in result.players] == ["attack"] * 5 + ["defense"] * 5

    frames = [frame for scene in result.scenes for frame in scene.frames]
    assert [f.t_ms for f in frames] == list(range(0, result.clip.duration_ms, 200))
    for frame in frames:
        assert frame.ball_xy_m is not None
        assert frame.metrics is not None
        positions = [p.model_dump() for p in frame.positions]
        assert frame.metrics.model_dump() == _compute_metrics(positions)

    setup, decision = result.scenes
    assert setup.prediction is None
    prediction = decision.prediction
    assert prediction is not None
    assert prediction.prediction_source == "rule_based_rollout"
    assert prediction.model_version == "playif-whatif-demo-v1"
    assert [p.action for p in prediction.paths] == ["pass", "drive", "shot"]
    for path in prediction.paths:
        assert path.ball_positions_m is not None
        assert len(path.ball_positions_m) == 5
        assert None not in path.ball_positions_m
        if path.action == "pass":
            assert path.target_player_id in {p.id for p in result.players[:5]}
        else:
            assert path.target_player_id is None

    for note in repo.get_notes(demo_id) or []:
        scene = next(s for s in result.scenes if s.id == note.scene_id)
        assert note.t_ms in {f.t_ms for f in scene.frames}


def test_non_allowlisted_demo_is_blocked(tmp_path: Path) -> None:
    _add_demo(tmp_path, "listed")
    _add_demo(tmp_path, "unlisted")
    _write(tmp_path / "public_allowlist.json", _allowlist(["listed"]))

    repo = DemoRepository(tmp_path)
    assert _ids(repo) == ["listed"]
    assert repo.get_result("unlisted") is None
    assert repo.get_notes("unlisted") is None


@pytest.mark.parametrize(
    ("catalog_source", "result_source"),
    [
        ("nba_sportvu_demo", "nba_sportvu_demo"),
        ("open_dataset_demo", "open_dataset_demo"),
        ("user_video", "user_video"),
        ("nba_sportvu_demo", "fictional_curated_demo"),
        ("fictional_curated_demo", "nba_sportvu_demo"),
        # Both are public sources, but the catalog and the result disagree.
        ("fictional_curated_demo", "synthetic"),
    ],
)
def test_uncleared_or_mismatched_source_is_blocked_even_when_allowlisted(
    tmp_path: Path, catalog_source: str, result_source: str
) -> None:
    _add_demo(tmp_path, "safe")
    _add_demo(
        tmp_path, "blocked", catalog_source=catalog_source, result_source=result_source
    )
    _write(tmp_path / "public_allowlist.json", _allowlist(["safe", "blocked"]))
    repo = DemoRepository(tmp_path)
    assert _ids(repo) == ["safe"]
    assert repo.get_result("blocked") is None
    assert _ids(DemoRepository(tmp_path, allow_unrestricted=True)) == [
        "safe",
        "blocked",
    ]


def test_public_sources_are_served(tmp_path: Path) -> None:
    assert PUBLIC_DEMO_ALLOWED_SOURCES == {"fictional_curated_demo", "synthetic"}
    for source in PUBLIC_DEMO_ALLOWED_SOURCES:
        _add_demo(tmp_path, source, catalog_source=source, result_source=source)
    _write(
        tmp_path / "public_allowlist.json",
        _allowlist(sorted(PUBLIC_DEMO_ALLOWED_SOURCES)),
    )
    assert set(_ids(DemoRepository(tmp_path))) == PUBLIC_DEMO_ALLOWED_SOURCES


def test_missing_default_allowlist_fails_closed(tmp_path: Path) -> None:
    _add_demo(tmp_path, "demo")
    assert DemoRepository(tmp_path).count() == 0
    assert _ids(DemoRepository(tmp_path, allow_unrestricted=True)) == ["demo"]


def test_allowing_unconfirmed_assets_fails_closed(tmp_path: Path) -> None:
    _add_demo(tmp_path, "demo")
    _write(
        tmp_path / "public_allowlist.json",
        _allowlist(["demo"], allow_unconfirmed_third_party_assets=True),
    )
    assert DemoRepository(tmp_path).count() == 0
    assert _ids(DemoRepository(tmp_path, allow_unrestricted=True)) == ["demo"]


@pytest.mark.parametrize("value", ["false", 0, None, "missing"])
def test_unconfirmed_assets_flag_must_be_an_explicit_boolean(
    tmp_path: Path, value: object
) -> None:
    allowlist = _allowlist(["demo"], allow_unconfirmed_third_party_assets=value)
    if value == "missing":
        del allowlist["allow_unconfirmed_third_party_assets"]
    with pytest.raises(ValidationError) as caught:
        PublicDemoAllowlist.model_validate(allowlist)
    assert [error["loc"] for error in caught.value.errors()] == [
        ("allow_unconfirmed_third_party_assets",)
    ]

    _add_demo(tmp_path, "demo")
    _write(tmp_path / "public_allowlist.json", allowlist)
    assert DemoRepository(tmp_path).count() == 0
    assert DemoRepository(tmp_path, allow_unrestricted=True).count() == 0


def test_unrestricted_setting_is_off_by_default_and_reaches_the_api(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    demo_dir = tmp_path / "demos"
    _add_demo(demo_dir, "demo")
    monkeypatch.setenv("COURTLAB_DB_PATH", str(tmp_path / "test.db"))
    monkeypatch.setenv("COURTLAB_STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("COURTLAB_DEMO_DIR", str(demo_dir))
    monkeypatch.delenv("COURTLAB_DEMO_ALLOWLIST_PATH", raising=False)
    monkeypatch.delenv("COURTLAB_ALLOW_UNRESTRICTED_DEMOS", raising=False)
    app = create_app(Settings.from_env(), start_worker=False)
    assert app.state.demos.count() == 0

    monkeypatch.setenv("COURTLAB_ALLOW_UNRESTRICTED_DEMOS", "true")
    app = create_app(Settings.from_env(), start_worker=False)
    assert app.state.demos.count() == 1


@pytest.mark.parametrize("content", ["{not json", "[]", "{}", '{"allowed_demo_ids": 1}'])
@pytest.mark.parametrize("explicit", [False, True])
def test_malformed_allowlist_fails_closed(
    tmp_path: Path, content: str, explicit: bool
) -> None:
    demo_dir = tmp_path / "demos"
    _add_demo(demo_dir, "demo")
    path = (tmp_path if explicit else demo_dir) / "public_allowlist.json"
    path.write_text(content, encoding="utf-8")
    for allow_unrestricted in (False, True):
        repo = DemoRepository(
            demo_dir,
            allowlist_path=path if explicit else None,
            allow_unrestricted=allow_unrestricted,
        )
        assert repo.count() == 0


def test_missing_explicit_allowlist_fails_closed(tmp_path: Path) -> None:
    _add_demo(tmp_path, "demo")
    _write(tmp_path / "public_allowlist.json", _allowlist(["demo"]))
    repo = DemoRepository(tmp_path, allowlist_path=tmp_path / "missing.json")
    assert repo.count() == 0


def test_allowlist_path_setting_reaches_the_api(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    allowlist_path = tmp_path / "custom.json"
    _write(allowlist_path, _allowlist([CURATED_IDS[1]]))
    monkeypatch.setenv("COURTLAB_DB_PATH", str(tmp_path / "test.db"))
    monkeypatch.setenv("COURTLAB_STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("COURTLAB_DEMO_DIR", str(DEMO_DIR))
    monkeypatch.delenv("COURTLAB_DEMO_ALLOWLIST_PATH", raising=False)
    assert Settings.from_env().demo_allowlist_path is None

    monkeypatch.setenv("COURTLAB_DEMO_ALLOWLIST_PATH", str(allowlist_path))
    with TestClient(create_app(Settings.from_env(), start_worker=False)) as client:
        items = client.get("/api/demos").json()["items"]
        assert [item["id"] for item in items] == [CURATED_IDS[1]]
        for resource in ("result", "notes", "video"):
            assert client.get(f"/api/demos/{NBA_ID}/{resource}").status_code == 404


@pytest.mark.parametrize(
    "ball_status", ["verified", "unverified_hidden", "not_available", None]
)
def test_clear_unverified_ball(ball_status: str | None) -> None:
    payload = _read(DEMO_DIR / CURATED_IDS[0] / "result.json")
    if ball_status is None:
        payload["pipeline_meta"] = None
    else:
        payload["pipeline_meta"]["ball_status"] = ball_status
    result = Result.model_validate(payload)
    before = result.model_copy(deep=True)

    _clear_unverified_ball(result)

    if ball_status == "verified":
        assert result == before
        return
    for scene in result.scenes:
        assert all(frame.ball_xy_m is None for frame in scene.frames)
    prediction = result.scenes[1].prediction
    assert prediction is not None
    assert all(path.ball_positions_m is None for path in prediction.paths)
    # Player paths are unaffected.
    assert [p.positions_m for p in prediction.paths] == [
        p.positions_m for p in before.scenes[1].prediction.paths
    ]


@pytest.mark.parametrize("ball_status", ["verified", "unverified_hidden", None])
def test_public_demo_hides_unverified_ball(
    tmp_path: Path, ball_status: str | None
) -> None:
    _add_demo(tmp_path, "demo")
    _write(tmp_path / "public_allowlist.json", _allowlist(["demo"]))
    path = tmp_path / "demo" / "result.json"
    payload = _read(path)
    if ball_status is None:
        payload["pipeline_meta"] = None
    else:
        payload["pipeline_meta"]["ball_status"] = ball_status
    _write(path, payload)

    result = DemoRepository(tmp_path).get_result("demo")
    assert result is not None
    balls = [frame.ball_xy_m for scene in result.scenes for frame in scene.frames]
    prediction = result.scenes[1].prediction
    assert prediction is not None
    balls += [path.ball_positions_m for path in prediction.paths]
    visible = ball_status == "verified"
    assert all((ball is not None) is visible for ball in balls)


@pytest.mark.parametrize(
    "script", ["Dockerfile", "backend/Dockerfile", "scripts/build_pages.sh"]
)
@pytest.mark.parametrize(
    ("catalog_source", "result_source", "allowlist", "error"),
    [
        ("fictional_curated_demo", "fictional_curated_demo", {}, None),
        ("synthetic", "synthetic", {}, None),
        ("nba_sportvu_demo", "nba_sportvu_demo", {}, "must not be published"),
        ("open_dataset_demo", "open_dataset_demo", {}, "must not be published"),
        ("user_video", "user_video", {}, "must not be published"),
        ("synthetic", "fictional_curated_demo", {}, "data_source differs"),
        ("synthetic", "synthetic", {"allowed_demo_ids": []}, "not in public_allowlist"),
        (
            "synthetic",
            "synthetic",
            {"allow_unconfirmed_third_party_assets": True},
            "must be false",
        ),
    ],
)
def test_bundle_scripts_enforce_the_same_policy(
    tmp_path: Path,
    script: str,
    catalog_source: str,
    result_source: str,
    allowlist: dict,
    error: str | None,
) -> None:
    src, dst = tmp_path / "src", tmp_path / "public"
    _add_demo(src, "demo", catalog_source=catalog_source, result_source=result_source)
    _write(src / "demo" / "notes.json", [])
    _write(src / "internal" / "result.json", {})
    _write(src / "public_allowlist.json", _allowlist(["demo"]) | allowlist)

    # Run the Python embedded in the build file, with its paths pointed at tmp_path.
    text = (REPO_ROOT / script).read_text(encoding="utf-8")
    match = re.search(r"<<'PY'\n(.*?)\nPY\n", text, re.DOTALL)
    assert match is not None
    code = match[1].replace('"/src"', repr(str(src))).replace(
        '"/public"', repr(str(dst))
    )
    proc = subprocess.run(
        [sys.executable, "-", str(src), str(dst)],
        input=code,
        capture_output=True,
        text=True,
        check=False,
    )
    if error is None:
        assert proc.returncode == 0, proc.stderr
        assert {str(p.relative_to(dst)) for p in dst.rglob("*") if p.is_file()} == {
            "public_allowlist.json",
            "catalog.json",
            "demo/result.json",
            "demo/notes.json",
        }
    else:
        assert proc.returncode != 0
        assert error in proc.stderr
        assert not dst.exists()


def test_nba_builder_refuses_the_public_demo_directory() -> None:
    spec = importlib.util.spec_from_file_location(
        "build_nba_demos", REPO_ROOT / "scripts" / "build_nba_demos.py"
    )
    assert spec is not None and spec.loader is not None
    builder = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(builder)

    assert builder.parse_args([]).out == REPO_ROOT / "data" / "internal" / "nba-demos"
    for out in (DEMO_DIR, DEMO_DIR / "nested", DEMO_DIR / ".." / "demos"):
        with pytest.raises(SystemExit, match="internal-only"):
            builder.parse_args(["--out", str(out)])
