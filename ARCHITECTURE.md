# CourtLab Studio Architecture

**Prototype API v1 · WM-09 Baseline + Public What-if Game + Coach Analysis Workspace (v2 quarter prototype gated off)**

This document covers system structure and the rules that must hold across components. For exact shapes and UI details, use the contracts:

- [contracts/prototype_openapi.json](contracts/prototype_openapi.json): demo, job, review, capabilities and quarter API schemas
- [contracts/AI_INTEGRATION.md](contracts/AI_INTEGRATION.md): `courtlab-ai` worker integration and the WM-09 decision
- [contracts/AI_WORKER_RUNBOOK.md](contracts/AI_WORKER_RUNBOOK.md): attaching a real worker, testing the quarter prototype, and the gates before production
- [contracts/DATASET_AND_WHATIF_STRATEGY.md](contracts/DATASET_AND_WHATIF_STRATEGY.md): dataset use, What-if model contract and public demo policy
- [contracts/UI_DESIGN_SPEC.md](contracts/UI_DESIGN_SPEC.md): screens, court drawing and copy

---

## 1. System overview

```text
Browser: React 19 + Vite + Tailwind CSS v4
  |
  |  /api/demos/**  (no login, GET only)     /api/auth/**, /api/jobs/**, /api/v2/quarter-jobs/**
  |  /api/capabilities                       (session cookie)
  v                                          v
FastAPI -------------------------------------------------------------
  DemoRepository                             Auth, job, note, review and quarter routes
  validated in memory at startup               |            |
  |                                            v            v
  v                                          SQLite       LocalStorage
data/demos/                                  users,       data/storage/
  public_allowlist.json, catalog.json        sessions,    videos/, results/,
  {id}/result.json, notes.json               jobs, notes, quarter_videos/, quarter_chunks/
  videos/{id}.mp4 (optional)                 reviews,         ^
                                             quarter jobs     |
                                             JobWorker (mock | command)
                                             QuarterJobWorker (synthetic only)
```

### Two product experiences

| | Public What-if mini-game | Coach Analysis Workspace |
|---|---|---|
| Routes | `/`, `/play`, `/play/:id`; `/analysis` for the detailed demo view | `/jobs`, `/jobs/:id`; `/quarter/:id` when the feature gate is on |
| Access | No login | Session required for private uploads, results, reviews and notes. Guests can open `/jobs` to see examples and sign in |
| Data | Fictional curated demos only | The signed-in coach's own jobs |

For a signed-in coach, `/` opens the workspace; the game stays at `/play`.

### Data layers

| | Public Demo Layer | Authenticated Coach Layer (v1 clips) |
|---|---|---|
| Purpose | Try the product on three original fictional scenes | Upload and review the coach's own clips |
| Source | Invented teams, players and trajectories, rights-cleared | Uploaded MP4, up to 30 s and 100 MB by default |
| Result | Static JSON built by `scripts/build_curated_demos.py` | JSON produced by `JobWorker` |
| Notes | Seeded notes are read-only; visitor notes stay in browser memory | Notes and scene reviews stored in SQLite |
| `data_source` | `fictional_curated_demo` | `user_video` (`synthetic` for the seeded sample job). Mock output is also `user_video`, so `is_synthetic` is what labels it |

Both layers return the same `Result` schema, so the frontend uses the same video, court and metrics components for both.

- **`LocalStorage`** is the backend's file store (`backend/app/storage.py`), not the browser API. The browser's `localStorage` only keeps the theme choice.
- **`JobWorker`** runs jobs on two threads inside the API process. The queue is in memory, so jobs that are waiting or running when the server stops are not resumed. `QuarterJobWorker` has its own in-memory pool, but it requeues unfinished chunks at startup (section 5).
- **Deployment:** the root `Dockerfile` serves the built frontend from FastAPI. Docker Compose runs nginx and the API as separate containers.
- **Public bundles:** `scripts/build_pages.sh`, the root `Dockerfile` and `backend/Dockerfile` copy only allowlisted demos and apply the source policy in section 4; any violation fails the build. The root `.dockerignore` also keeps NBA assets, the local database and uploads out of the build context. Docker Compose mounts the local `data/` over the image's copy, so there only the runtime checks apply.

### Coach Review Workspace

`/jobs/:id` has three regions that share one scene and time:

1. **Stage:** video and 2D court in sync.
2. **Timeline:** scenes and tactical events, plus a side-by-side comparison of two moments.
3. **Side panel:** context and WM-17 spacing metrics, the WM-14 calibration and roster review, and coach notes.

### Upload flow (v1 clips)

1. `POST /api/jobs` checks size and MP4 type, stores the file and returns `202` with a `queued` job.
2. The worker checks decoding and duration with `ffprobe`.
3. `mock` mode builds synthetic coordinates. `command` mode runs the external `courtlab-ai` command, with a 300 s limit. Without `COURTLAB_WORKER_COMMAND` the job fails with `analysis_failed`; mock coordinates are never substituted.
4. The output is validated against `Result`, sanitized with the rules in section 3, and saved as JSON.
5. The job becomes `ready` if at least one scene is ready, otherwise `review_required`. Errors give `failed`. `POST /api/jobs/{id}/retry` queues a failed job again if its video is still stored.

---

## 2. Court and time coordinates

All API positions use a FIBA `28 × 15 m` court in meters, with the origin at center court.

| Axis | Range | Direction |
|---|---|---|
| `x` | `[-14, 14]` | Court length, baseline to baseline |
| `y` | `[-7.5, 7.5]` | Court width, sideline to sideline |

- **Sampling:** 5 Hz, one frame every `200 ms`. `t_ms` is an integer offset from the start of the clip, up to `30000`. In v2 it is the time in the original video, up to `1800000`.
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

## 3. AI honesty invariants

WM-09 concluded that the **service defaults stay unchanged**. Later additions (WM-14 review, WM-17 metrics, WM-18 suggestions) follow the same principle. These rules must hold:

1. **Missing players are not guessed.** Occluded frames keep `null` positions, with `review_state: "review_required"` and an issue such as `missing_players`.
2. **One rule decides which frames are valid.** `is_valid_10player_frame` (`backend/app/tactics_geometry.py`) requires all of:
   - a `ready` scene and frame, with no `missing_players` or `uncalibrated` issue or status
   - an `observation_status` other than `missing` or `estimated`
   - ten distinct player IDs, all with positions on the court

   Any other frame loses its metrics and cannot count toward v1 valid coverage or WM-18 windows. The synthetic quarter worker still uses a shorter check when it counts valid frames; the runbook lists this as a fix to make before attaching a real one. The frontend applies the same checks plus a 5-against-5 role split, and shows `–` instead of a replacement value.
3. **The ball is shown only when verified.** Uploads use `ball_status: "unverified_hidden"`. Curated demos use `"verified"` because their ball path is authored. Missing `pipeline_meta` counts as unverified.
4. **Rules 2, 3 and 8 are enforced on save and on read.** `sanitize_result` sets unverified `ball_xy_m` and predicted `ball_positions_m` to `null`, clears invalid metrics and filters events. Running it again on read covers older files, which are left unchanged on disk. Quarter chunks always have the ball hidden.
5. **Predictions are off by default.** `prediction` is `null` in mock results. Curated demos include one precomputed `rule_based_rollout`, not model output. Any prediction is labeled `experimental` and drawn only when the user turns it on.
6. **Metadata records what ran.** `post_link_applied` means post-link was actually applied. Setting `COURTLAB_WM09_POST_LINK` only requests it.
7. **Sources stay distinct.** Curated demo coordinates are fictional. They are neither real tracking data nor WM-09 model output. The UI must not suggest otherwise.
8. **WM-18 suggestions are candidates only.** They are off by default (`COURTLAB_WM18_TACTICS_ENABLED=false`). An event is kept only when it is centered on 13 consecutive valid frames (±1,200 ms) and its window matches. The server resets its status to `candidate`; only a coach review can confirm or reject it. WM-18 is not a counterfactual world model.
9. **Synthetic output is labeled.** Mock jobs carry `is_synthetic: true`. Older rows without the flag are backfilled when their `pipeline_version` starts with `mock` or `synthetic`.
10. **Original observations are immutable (WM-14).** A review never edits the result JSON or `original_candidates`. Each save adds a new revision to `scene_reviews`, and the latest revision of each scene sets the job's `review_status`.

The server can remove unsupported claims but cannot detect a false one. It trusts the external command on `ball_status: "verified"`, `observation_status` and metric values, so the command must report them truthfully and must not fill in missing players.

---

## 4. Security and isolation

| | `/api/demos/**` | `/api/jobs/**` (incl. `/retry`, `/reviews`) | `/api/v2/quarter-jobs/**` | `/api/capabilities` |
|---|---|---|---|---|
| Authentication | None | Session cookie, otherwise `401` | Session cookie, otherwise `401` | None |
| Feature gate | None | None | `403 feature_disabled` unless enabled; checked after sign-in | None |
| Methods | `GET` only | `GET`, `POST` | `GET`, `POST`, `PUT` (upload) | `GET` only |
| Scope | Catalogued and allowlisted demos only | Jobs owned by the signed-in coach | Quarter jobs owned by the signed-in coach | Modes, flags and limits; no user data |
| Unknown or forbidden ID | `404` | `404`, the same for another coach's job | `404`, the same for another coach's job | – |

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

- Results, notes, reviews, retries, videos and quarter chunks all go through an owner-filtered job lookup.
- The session cookie is `HttpOnly` and `SameSite=Lax`. Set `COURTLAB_COOKIE_SECURE=true` behind HTTPS.
- SQLite stores session tokens as hashes and passwords as salted PBKDF2-SHA256.
- Storage keys cannot resolve outside `COURTLAB_STORAGE_DIR`.
- The seeded coach accounts have public passwords and are for demos only.

---

## 5. v2 quarter analysis (gated prototype)

The v2 API plans, stores and serves quarter-length videos, but **its coordinates are synthetic**. No real quarter worker exists yet.

| Setting | Default | Effect |
|---|---|---|
| `COURTLAB_QUARTER_MODE_ENABLED` | `false` | Opens `/api/v2/quarter-jobs/**` and the quarter UI |
| `COURTLAB_QUARTER_REAL_INFERENCE_ENABLED` | `false` | Reserved; currently has no effect. The API reports `false` and marks every quarter job synthetic, whatever the setting |

- **Upload:** one privately stored MP4 per job, up to 30 min and 2 GB by default, sent in parts with an `Upload-Offset` header. The file size on disk decides the resume position, and the database is reconciled to it.
- **Chunks:** each context window is at most 30 s. The overlap setting is the total that adjacent contexts share, split across both sides of the boundary. With the default 2 s (1 s per side), the canonical stride is 28 s.
- **Deduplication:** a chunk keeps only the frames inside its half-open canonical range, so each timestamp is published once.
- **Roster:** player slots are local to a chunk, so every chunk asks for a roster review. Identity is not linked across chunks.
- **Coverage:** `processed_coverage_pct` and `valid_10player_coverage_pct` are separate. Processed video is not necessarily usable video.
- **Retry:** only a failed chunk can be retried; completed chunks are not processed again.
- **Restart:** when quarter mode is on, startup returns `processing` chunks to `queued` and enqueues every queued chunk of a fully uploaded job. Finished and failed chunks are not touched. This assumes one API process per database.
- **WM-18:** a chunk's events pass the same 13-frame window check as v1 on every read, and only in a `ready` chunk.
- **Reading:** the manifest lists chunk summaries. Frames come from a paginated API (up to 10 chunks per page, or one by `t_ms`), and the page loads only the chunk under the playhead.

Known limits: v1 clip jobs are not resumed after a restart, several API processes cannot share one quarter database, and the browser's upload state does not survive a page reload. The [runbook](contracts/AI_WORKER_RUNBOOK.md) lists the benchmark and the gates before production.

---

## 6. CI

`.github/workflows/ci.yml` runs on pushes and pull requests to `main`:

| Job | Checks |
|---|---|
| `contract` | OpenAPI JSON syntax; fixture, demo allowlist, catalog, results and notes against the Pydantic schemas; unconfirmed third-party assets are disallowed; every catalogued demo is allowlisted, with a matching and public `data_source`; a video file for each demo with `has_video` |
| `backend` | `pytest` with ffmpeg installed |
| `frontend` | Unit tests, TypeScript check and production build |
