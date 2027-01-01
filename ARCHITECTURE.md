# CourtLab Studio Architecture

**Prototype API v1 · WM-09 Baseline + Public Curated Demo Layer**

This document covers system structure and the rules that must hold across components. For exact shapes and UI details, use the contracts:

- [contracts/prototype_openapi.json](contracts/prototype_openapi.json): demo and job API schemas
- [contracts/AI_INTEGRATION.md](contracts/AI_INTEGRATION.md): `courtlab-ai` worker integration and the WM-09 decision
- [contracts/DATASET_AND_WHATIF_STRATEGY.md](contracts/DATASET_AND_WHATIF_STRATEGY.md): dataset use, What-if model contract and public demo policy
- [contracts/UI_DESIGN_SPEC.md](contracts/UI_DESIGN_SPEC.md): screens, court drawing and copy

---

## 1. System overview

```text
Browser: React 19 + Vite + Tailwind CSS v4
  |
  |  /api/demos/**  (no login, GET only)     /api/auth/**, /api/jobs/**  (session cookie)
  v                                          v
FastAPI -------------------------------------------------------------
  DemoRepository                             Auth, job and note routes
  validated in memory at startup               |            |
  |                                            v            v
  v                                          SQLite       LocalStorage
data/demos/                                  users,       data/storage/
  public_allowlist.json, catalog.json        sessions,    videos/, results/
  {id}/result.json, notes.json               jobs, notes      ^
  videos/{id}.mp4 (optional)                                  |
                                             JobWorker (mock | command)
```

| | Public Demo Layer | Authenticated Coach Layer |
|---|---|---|
| Purpose | Try the product on three original fictional scenes | Upload and review the coach's own clips |
| Source | Invented teams, players and trajectories, rights-cleared | Uploaded MP4, up to 30 s and 100 MB by default |
| Result | Static JSON built by `scripts/build_curated_demos.py` | JSON produced by `JobWorker` |
| Notes | Seeded notes are read-only; visitor notes stay in browser memory | Stored in SQLite |
| `data_source` | `fictional_curated_demo` | `user_video` (`synthetic` for the seeded sample job) |

Both layers return the same `Result` schema, so the frontend uses the same video, court and metrics components for both.

- **`LocalStorage`** is the backend's file store (`backend/app/storage.py`), not the browser API. The browser's `localStorage` only keeps the theme choice.
- **`JobWorker`** runs jobs on two threads inside the API process. The queue is in memory, so jobs that are waiting or running when the server stops are not resumed.
- **Deployment:** the root `Dockerfile` serves the built frontend from FastAPI. Docker Compose runs nginx and the API as separate containers.
- **Public bundles:** `scripts/build_pages.sh`, the root `Dockerfile` and `backend/Dockerfile` copy only allowlisted demos and apply the source policy in section 4; any violation fails the build. The root `.dockerignore` also keeps NBA assets, the local database and uploads out of the build context. Docker Compose mounts the local `data/` over the image's copy, so there only the runtime checks apply.

### Upload flow

1. `POST /api/jobs` checks size and MP4 type, stores the file and returns `202` with a `queued` job.
2. The worker checks decoding and duration with `ffprobe`.
3. `mock` mode builds synthetic coordinates. `command` mode runs the external `courtlab-ai` command, with a 300 s limit.
4. The output is validated against `Result`, unverified ball positions (observed and predicted) are cleared, and the JSON is saved.
5. The job becomes `ready` if at least one scene is ready, otherwise `review_required`. Errors give `failed`.

---

## 2. Court and time coordinates

All API positions use a FIBA `28 × 15 m` court in meters, with the origin at center court.

| Axis | Range | Direction |
|---|---|---|
| `x` | `[-14, 14]` | Court length, baseline to baseline |
| `y` | `[-7.5, 7.5]` | Court width, sideline to sideline |

- **Sampling:** 5 Hz, one frame every `200 ms`. `t_ms` is an integer offset from the start of the clip, up to `30000`.
- **Players:** a result has 0 or 10 players, and every frame has 10 position entries. An unobserved position is `null`, never `[0, 0]`.
- **Sync:** the court shows the latest frame at or before the video time. A gap of more than 200 ms counts as no observation.

### NBA SportVU normalization (internal only)

SportVU uses a `94 × 50 ft` court with the origin in a corner, sampled at 25 Hz. The build script interpolates it to 5 Hz and scales each axis separately:

```text
x_m = (x_ft / 94 - 0.5) * 28
y_m = (0.5 - y_ft / 50) * 15
```

The `y` axis is flipped, and values are clamped to the court and rounded to 3 decimals. This maps relative court position, not exact physical distance: the scale is about 2.3% smaller than true meters along the length and 1.6% smaller across the width. Distances and widths are therefore approximate.

The SkillCorner ACB adapter does not flip `y`: it keeps the source `+y`, bottom to top of the broadcast view. Align the axes before combining ACB and SportVU data.

---

## 3. WM-09 alignment and honesty invariants

WM-09 concluded that the **service defaults stay unchanged**. These rules must hold:

1. **Missing players are not guessed.** Occluded frames keep `null` positions, with `review_state: "review_required"` and an issue such as `missing_players`.
2. **No metrics without reliable data.** Frames that need review use `metrics: null`. The frontend shows `–` and does not calculate a replacement.
3. **The ball is shown only when verified.** Uploads use `ball_status: "unverified_hidden"`. Curated demos use `"verified"` because their ball path is authored. Missing `pipeline_meta` counts as unverified.
4. **The worker enforces rule 3.** It sets every `ball_xy_m` and predicted `ball_positions_m` to `null` before saving unless the status is `verified`.
5. **Predictions are off by default.** `prediction` is `null` in mock results. Curated demos include one precomputed `rule_based_rollout`, not model output. Any prediction is labeled `experimental` and drawn only when the user turns it on.
6. **Metadata records what ran.** `post_link_applied` means post-link was actually applied. Setting `COURTLAB_WM09_POST_LINK` only requests it.
7. **Sources stay distinct.** Curated demo coordinates are fictional. They are neither real tracking data nor WM-09 model output. The UI must not suggest otherwise.

The schema does not enforce the combinations in rules 1–3. The external command must follow rules 1 and 2 itself; the worker only guarantees the ball rule.

---

## 4. Security and isolation

| | `/api/demos/**` | `/api/jobs/**` |
|---|---|---|
| Authentication | None | Session cookie, otherwise `401` |
| Methods | `GET` only | `GET`, `POST` |
| Scope | Catalogued and allowlisted demos only | Jobs owned by the signed-in coach |
| Unknown or forbidden ID | `404` | `404`, the same for another coach's job |

**Demo layer**

- `public_allowlist.json` (or `COURTLAB_DEMO_ALLOWLIST_PATH`) is required and limits which IDs are served. If it is missing, invalid, or sets `allow_unconfirmed_third_party_assets` to `true`, no demos are served.
- Even an allowlisted demo is served only if the catalog and the result have the same `data_source` and it is `fictional_curated_demo` or `synthetic` (`PUBLIC_DEMO_ALLOWED_SOURCES`). CI and the public bundles enforce the same rules.
- Ball coordinates, including What-if ball paths, are cleared on load unless `ball_status` is `verified`.
- `COURTLAB_ALLOW_UNRESTRICTED_DEMOS=true` is for local development and tests only. It makes the allowlist file optional and skips the source policy. An allowlist that is present must still be valid and still limits the IDs.
- IDs must match `^[A-Za-z0-9_-]{1,64}$`. A stray video without a catalog entry is not served.
- Video paths are resolved before the containment check, so a symlink cannot lead outside its base directory. The base is `COURTLAB_DEMO_DIR` or `COURTLAB_DEMO_VIDEOS_DIR`.
- Catalog, result and note files are read as trusted local data. The symlink check covers videos only.
- Invalid entries are logged and skipped at startup, so bad demo data cannot stop the job API. CI checks the same files strictly.

**Coach layer**

- Results, notes and videos all go through an owner-filtered job lookup.
- The session cookie is `HttpOnly` and `SameSite=Lax`. Set `COURTLAB_COOKIE_SECURE=true` behind HTTPS.
- SQLite stores session tokens as hashes and passwords as salted PBKDF2-SHA256.
- Storage keys cannot resolve outside `COURTLAB_STORAGE_DIR`.
- The seeded coach accounts have public passwords and are for demos only.

---

## 5. CI

`.github/workflows/ci.yml` runs on pushes and pull requests to `main`:

| Job | Checks |
|---|---|
| `contract` | OpenAPI JSON syntax; fixture, demo allowlist, catalog, results and notes against the Pydantic schemas; unconfirmed third-party assets are disallowed; every catalogued demo is allowlisted, with a matching and public `data_source`; a video file for each demo with `has_video` |
| `backend` | `pytest` with ffmpeg installed |
| `frontend` | TypeScript check and production build |
