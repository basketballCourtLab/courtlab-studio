"""Validate and sync a CONTRACT v1 scene bundle exported from basketballCourtLab/courtlab-ai.

Usage:
  # Validate current data/manifest.json and referenced data files (used in CI)
  python scripts/sync_from_courtlab_ai.py --verify

  # Import a newly exported bundle from courtlab-ai and update data/manifest.json
  python scripts/sync_from_courtlab_ai.py \
    --input /path/to/exported_scenes.json \
    --target data/acb_b_rel512_scenes.json \
    --ai-commit f509eb8
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import json
import math
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
MANIFEST_PATH = ROOT / "data" / "manifest.json"
VALID_ACTIONS = {"pass", "drive", "shot", None}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _check_frame10(frame: Any, label: str) -> None:
    if not isinstance(frame, list) or len(frame) != 10:
        raise ValueError(f"{label}: expected 10 players, got {type(frame).__name__}")
    for idx, pt in enumerate(frame):
        if pt is None:
            continue
        if (
            not isinstance(pt, list)
            or len(pt) != 2
            or not all(isinstance(v, (int, float)) and math.isfinite(v) for v in pt)
        ):
            raise ValueError(f"{label}[{idx}]: expected finite [x, y] or null, got {pt!r}")


def validate_bundle(path: Path) -> dict[str, Any]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("version") != 1:
        raise ValueError(f"{path.name}: version must be 1, got {data.get('version')!r}")
    scenes = data.get("scenes")
    if not isinstance(scenes, list):
        raise ValueError(f"{path.name}: scenes must be a list")

    action_counts: collections.Counter[str] = collections.Counter()
    seen_ids: set[str] = set()
    for i, sc in enumerate(scenes):
        sid = sc.get("id")
        if not isinstance(sid, str) or not sid:
            raise ValueError(f"{path.name}: scene[{i}] missing string id")
        if sid in seen_ids:
            raise ValueError(f"{path.name}: duplicate scene id {sid}")
        seen_ids.add(sid)

        act = sc.get("action")
        if act not in VALID_ACTIONS:
            raise ValueError(f"{path.name}: scene[{sid}] invalid action {act!r}")
        action_counts[str(act)] += 1

        actual = sc.get("actual")
        if not isinstance(actual, list) or len(actual) not in (1, 6):
            raise ValueError(f"{path.name}: scene[{sid}] actual must have 1 or 6 frames")
        for f_i, fr in enumerate(actual):
            _check_frame10(fr, f"{sid}.actual[{f_i}]")

        paths = sc.get("paths")
        if not isinstance(paths, list) or len(paths) != 3:
            raise ValueError(f"{path.name}: scene[{sid}] paths must have 3 actions")
        for a_i, action_path in enumerate(paths):
            if not isinstance(action_path, list) or len(action_path) != 5:
                raise ValueError(f"{path.name}: scene[{sid}].paths[{a_i}] must have 5 steps")
            for s_i, fr in enumerate(action_path):
                _check_frame10(fr, f"{sid}.paths[{a_i}][{s_i}]")

    return {
        "scene_count": len(scenes),
        "actions": dict(action_counts),
        "dataset_info": data.get("dataset_info") or {},
        "bytes": path.stat().st_size,
        "sha256": sha256_file(path),
    }


def verify_manifest() -> None:
    if not MANIFEST_PATH.exists():
        raise FileNotFoundError(f"Missing {MANIFEST_PATH}")
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    for key, entry in manifest.get("bundles", {}).items():
        rel = Path(entry["path"])
        full = ROOT / rel
        if not full.exists():
            if entry.get("required_in_ci", True):
                raise FileNotFoundError(f"Bundle '{key}' missing at {rel}")
            print(f"SKIP optional bundle '{key}' (not present locally): {rel}")
            continue
        info = validate_bundle(full)
        if info["sha256"] != entry["sha256"]:
            raise ValueError(
                f"SHA-256 mismatch for '{key}' ({rel}): expected {entry['sha256']}, got {info['sha256']}"
            )
        if info["scene_count"] != entry["scene_count"]:
            raise ValueError(
                f"Scene count mismatch for '{key}': expected {entry['scene_count']}, got {info['scene_count']}"
            )
        print(f"OK {key}: {rel} ({info['scene_count']} scenes, {info['bytes']:,} bytes, sha256={info['sha256'][:12]}...)")


def sync_bundle(src: Path, target: Path, ai_commit: str) -> None:
    info = validate_bundle(src)
    target_abs = target if target.is_absolute() else ROOT / target
    target_abs.parent.mkdir(parents=True, exist_ok=True)
    if src.resolve() != target_abs.resolve():
        shutil.copy2(src, target_abs)

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8")) if MANIFEST_PATH.exists() else {"version": 1, "bundles": {}}
    rel = str(target_abs.relative_to(ROOT))
    ds = info["dataset_info"]
    key = "production" if not ds.get("is_synthetic", False) else "sample"
    manifest["updated_at"] = datetime.now(timezone.utc).isoformat()
    manifest["courtlab_ai_repo"] = "https://github.com/basketballCourtLab/courtlab-ai"
    manifest["courtlab_ai_commit"] = ai_commit
    manifest.setdefault("bundles", {})[key] = {
        "path": rel,
        "required_in_ci": True,
        "is_synthetic": bool(ds.get("is_synthetic", False)),
        "model_name": ds.get("model_name", "unknown"),
        "model_checkpoint": ds.get("model_checkpoint", "unknown"),
        "split": ds.get("split", "unknown"),
        "games": ds.get("games", []),
        "scene_count": info["scene_count"],
        "actions": info["actions"],
        "bytes": info["bytes"],
        "sha256": info["sha256"],
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Synced '{key}' -> {rel} ({info['scene_count']} scenes) and updated {MANIFEST_PATH.relative_to(ROOT)}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--verify", action="store_true", help="Verify all bundles listed in data/manifest.json")
    parser.add_argument("--input", type=Path, help="Source CONTRACT v1 JSON bundle")
    parser.add_argument("--target", type=Path, default=Path("data/acb_b_rel512_scenes.json"))
    parser.add_argument("--ai-commit", default="f509eb8", help="Source basketballCourtLab/courtlab-ai git commit")
    args = parser.parse_args()

    if args.verify:
        verify_manifest()
        return
    if not args.input:
        parser.error("Provide --verify or --input <path>")
    sync_bundle(args.input, args.target, args.ai_commit)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
