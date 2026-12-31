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
cp -R "$ROOT_DIR/data/demos" "$DIST_DIR/data/demos"
cp "$ROOT_DIR/data/fixtures/demo_job_result.json" "$DIST_DIR/data/fixtures/demo_job_result.json"
cp "$DIST_DIR/index.html" "$DIST_DIR/404.html"
touch "$DIST_DIR/.nojekyll"

echo "Built GitHub Pages bundle in $DIST_DIR"
