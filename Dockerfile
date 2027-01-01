# syntax=docker/dockerfile:1
# Unified full-stack production Dockerfile (builds frontend SPA + serves FastAPI & deploy data)
FROM node:22-slim AS frontend-builder
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# Public address of the site, for absolute link-preview image URLs
ARG COURTLAB_PUBLIC_URL=
RUN npm run build

# Selects the public demos. Only this stage's /public is copied into the final image,
# so non-allowlisted demos (NBA SportVU) never reach a shipped layer.
# Keep this stage in step with backend/Dockerfile and scripts/build_pages.sh.
FROM python:3.13-slim AS public-demos
COPY data/demos /src
RUN python - <<'PY'
import json
import re
import shutil
from pathlib import Path

ALLOWED_SOURCES = {"fictional_curated_demo", "synthetic"}
src, dst = Path("/src"), Path("/public")


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


allowlist = load(src / "public_allowlist.json")
if allowlist.get("allow_unconfirmed_third_party_assets") is not False:
    raise SystemExit("public_allowlist.json: allow_unconfirmed_third_party_assets must be false")
allowed = allowlist["allowed_demo_ids"]
if not isinstance(allowed, list):
    raise SystemExit("public_allowlist.json: allowed_demo_ids must be a list")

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

FROM python:3.13-slim AS runtime
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

COPY backend/app ./backend/app
COPY contracts ./contracts
COPY data/.gitkeep ./data/.gitkeep
COPY data/fixtures ./data/fixtures
COPY --from=public-demos /public ./data/demos
COPY --from=frontend-builder /build/frontend/dist ./frontend/dist
RUN mkdir -p /app/data/storage

EXPOSE 8000
CMD ["sh", "-c", "uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port ${PORT:-8000}"]
