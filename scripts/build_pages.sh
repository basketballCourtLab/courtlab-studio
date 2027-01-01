#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="$ROOT_DIR/frontend/dist"

cd "$ROOT_DIR/frontend"
VITE_STATIC_MODE=1 \
VITE_BASE_PATH="/courtlab-studio/" \
COURTLAB_PUBLIC_URL="https://basketballcourtlab.github.io/courtlab-studio" \
npm run build

mkdir -p "$DIST_DIR/data/fixtures"
rm -rf "$DIST_DIR/data/demos"
# Copies allowlisted demos only; any policy violation aborts the build.
python3 - "$ROOT_DIR/data/demos" "$DIST_DIR/data/demos" <<'PY'
import json
import re
import shutil
import sys
from pathlib import Path

ALLOWED_SOURCES = {"fictional_curated_demo", "synthetic"}
src, dst = Path(sys.argv[1]), Path(sys.argv[2])


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


allowlist = load(src / "public_allowlist.json")
if allowlist.get("allow_unconfirmed_third_party_assets") is not False:
    raise SystemExit("public_allowlist.json: allow_unconfirmed_third_party_assets must be false")
allowed = allowlist["allowed_demo_ids"]
if not isinstance(allowed, list):
    raise SystemExit("public_allowlist.json: allowed_demo_ids must be a list")

# Check everything before copying anything.
files = [Path("public_allowlist.json"), Path("catalog.json")]
items = load(src / "catalog.json")["items"]
if not items:
    raise SystemExit("catalog.json lists no demos")
for item in items:
    demo_id = item["id"]
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", demo_id) or demo_id not in allowed:
        raise SystemExit(f"{demo_id}: in catalog.json but not in public_allowlist.json")
    result = Path(demo_id) / "result.json"
    source, result_source = item["data_source"], load(src / result)["data_source"]
    if source != result_source:
        raise SystemExit(f"{demo_id}: data_source differs: {source} / {result_source}")
    if source not in ALLOWED_SOURCES:
        raise SystemExit(f"{demo_id}: {source} demos must not be published")
    files += [result, Path(demo_id) / "notes.json"]
    if item.get("has_video") is True:
        files.append(Path("videos") / f"{demo_id}.mp4")

for file in files:
    (dst / file).parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src / file, dst / file)
print(f"Bundled {len(items)} allowlisted demos")
PY
cp "$ROOT_DIR/data/fixtures/demo_job_result.json" "$DIST_DIR/data/fixtures/demo_job_result.json"
cp "$DIST_DIR/index.html" "$DIST_DIR/404.html"
touch "$DIST_DIR/.nojekyll"

echo "Built GitHub Pages bundle in $DIST_DIR"
