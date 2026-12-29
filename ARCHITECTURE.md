# CourtLab • Possession Studio — Architecture & Shared Contract (v1)

Single source of truth for parallel backend (`backend/`) and frontend (`frontend/`) development.
Aligned with Confluence `01~10`, `98580` (Frontend References), and `basketballCourtLab/courtlab-ai` (`CONTRACT.md`, `WM03_PROTOCOL.md`).

---

## 1. Ownership Boundaries

| Scope | Owner | Rules |
|---|---|---|
| `ARCHITECTURE.md`, `README.md`, `.gitignore`, `scripts/`, `data/` | Orchestrator | Do not modify `data/` fixtures or `scripts/` from workers. |
| `backend/**` | Worker 1 (`claude/claude-opus-5-6`, medium) | FastAPI REST API + spacing engine + CONTRACT v1 job importer + minimal `tests/test_smoke.py`. No frontend edits. |
| `frontend/**` | Worker 2 (`paseo-agy-acp-2/gemini-helium`, high) | Vite + React 19 + TypeScript + Tailwind CSS v4 studio UI. No backend edits. |

---

## 2. Canonical Court & Time Coordinate System (FIBA 28 × 15 m)

- **Origin:** Center of full court `(0.0, 0.0)` in **meters**.
- **X-axis (length):** `x ∈ [-14.0, +14.0]` m (baseline to baseline).
- **Y-axis (width):** `y ∈ [-7.5, +7.5]` m (sideline to sideline).
- **Baskets:** Left hoop `(-12.425, 0.0)`, Right hoop `(+12.425, 0.0)` (FIBA 1.575 m from baseline; 3-pt arc radius `6.75 m`, corner straight lines `y = ±6.6 m`, key `5.8 m` deep × `4.9 m` wide).
- **Sampling rate:** `5 Hz` (`dt = 0.2 s`).
- **Time window (per scene):**
  - `history`: 11 frames (`t = -2.0s` .. `0.0s`, index `0..10`), anchor frame = index `10` (`0.2 s` before event onset).
  - `actual`: 6 frames (`t = 0.0s` .. `+1.0s`, index `0..5`), where index `0` is the anchor frame and `1..5` are observed future steps (`+0.2s .. +1.0s`). For video uploads, `actual` may contain only `1` frame (anchor).
  - `paths`: `[3][5][10][2]` — 3 conditioned actions in fixed order `[0: "pass", 1: "drive", 2: "shot"]` × 5 future steps (`+0.2s .. +1.0s`) × 10 players × `[x, y]`.
- **Player ordering (`0..9`):**
  - `0..4`: Offense players #1–#5 (sorted by player ID within the possession).
  - `5..9`: Defense players #1–#5 (sorted by player ID within the possession).
- **Ball:** Intentionally masked (`isDetected=0` in ACB tracking; airborne ball cannot be homography-projected in video).
- **Direction of play:** Player coordinates (`history`, `actual`, `paths`, `all_mode_paths`) keep the real direction of play, so about half of the ACB possessions attack the right hoop. `meta.event_location` is already turned to attack the left hoop. The frontend turns each scene 180° when needed (`normalizeScene` in `frontend/src/lib/court.ts`), so every play is drawn attacking the left hoop.
- **Left and right:** For a team attacking the left hoop, positive `y` is its left side. SkillCorner's region names and drive directions agree with this.
- **Missing observations:** Any unobserved `(x, y)` coordinate in `history` or `actual` is represented as `null` (JSON `null`), never silently replaced with `(0, 0)`.

---

## 3. Data File Contract (`CONTRACT.md` v1 + Extended Metadata)

Both `data/acb_b_rel512_scenes.json` (real `WM-03 B_rel512` predictions, gitignored) and `data/sample_scenes.json` (synthetic fixture, committed) follow `version: 1` so any `scenes.json` or `video.json` from `courtlab-ai` is 100% compatible.

```json
{
  "version": 1,
  "dataset_info": {
    "source": "SkillCorner Open Data ACB (2025-26) | WM-03 B_rel512",
    "is_synthetic": false,
    "model_name": "WM-03 B_rel512",
    "model_params": 13567211,
    "model_checkpoint": "B_rel512_f0_s29_final.pt",
    "split": "fold0_heldout_val",
    "games": ["179612", "184439"],
    "benchmark": {
      "top_ade_m": 0.3296,
      "top_fde_m": 0.6443,
      "cv_ade_m": 0.4586,
      "drive_actor_ade_m": 0.6630,
      "cv_drive_actor_ade_m": 0.9227,
      "drive_ap": 0.2940,
      "drive_p10": 0.3958,
      "macro_f1": 0.5155,
      "policy_macro_f1": 0.5666,
      "actor_acc": 0.5835,
      "brier": 0.3882,
      "gpu_p95_ms": 1.88
    },
    "caveat": "Action scores represent observational classification from 0.2s pre-event tracking only; not shot-success, win probability, or causal recommendation."
  },
  "scenes": [
    {
      "id": "179612/chance-179612-1-4/1025",
      "action": "drive",
      "scores": [0.54, 0.31, 0.15],
      "policy_scores": [0.35, 0.52, 0.13],
      "actual": [
        [[x, y], "... 10 players (each [x,y] or null)"]
      ],
      "paths": [
        "pass: 5 x 10 x [x, y]",
        "drive: 5 x 10 x [x, y]",
        "shot: 5 x 10 x [x, y]"
      ],
      "mode_weights": [[0.7, 0.15, 0.1, 0.05], "...", "..."],
      "all_mode_paths": "optional [3][4][5][10][2] for multi-modal uncertainty fan",
      "history": "optional [11][10] of [x,y] | null (-2.0s .. 0.0s)",
      "actor_probs": [0.05, 0.72, 0.11, 0.08, 0.04],
      "actual_actor_slot": 1,
      "similar_ids": [
        {"id": "184439/...", "similarity": 0.91, "action": "pass", "contrast_reason": "Similar spacing at anchor; offense chose pass instead of drive"}
      ],
      "meta": {
        "game_id": "179612",
        "chance_id": "chance-179612-1-4",
        "possession_id": "possession-179612-1-4",
        "period": 1,
        "game_clock": 512.4,
        "shot_clock": 14.2,
        "off_team_id": "1325",
        "def_team_id": "1339",
        "home_score": 14,
        "away_score": 11,
        "pts_scored": 2,
        "outcome": "MADE_2PT",
        "has_screen": true,
        "has_off_ball_screen": false,
        "region": "right wing three",
        "event_location": [7.2, 4.1],
        "event_detail": {"direction": "middle", "blowby": true, "end_type": "shot"},
        "missing_history_rate": 0.018,
        "missing_future_rate": 0.0,
        "observed_ade_m": 0.312,
        "cv_ade_m": 0.448,
        "actor_ade_m": 0.540
      }
    }
  ]
}
```

> **Minimal v1 compatibility rule:** Imported JSON files from `studio.html` / `courtlab-ai` only require `version: 1` and per-scene `id`, `action` (`"pass"|"drive"|"shot"|null`), `scores` (`[3]` optional), `actual` (1 or 6 frames × 10 × `[x,y]`), `paths` (`3 × 5 × 10 × [x,y]`). Backend MUST normalize missing optional fields cleanly.

---

## 4. Spacing Metrics Specification (Shared Backend & Frontend)

For any frame `players[0..9]` (each `[x, y] | null`):
- `attack_valid`: valid points in `players[0..4]`
- `defense_valid`: valid points in `players[5..9]`
- **`attack_width_m`**: `max(y) - min(y)` across `attack_valid` (null if `< 2` valid)
- **`defense_width_m`**: `max(y) - min(y)` across `defense_valid` (null if `< 2` valid)
- **`attack_depth_m`**: `max(x) - min(x)` across `attack_valid` (null if `< 2` valid)
- **`nearest_defender_m`**: length-5 list where entry `i` is `min_{j in defense_valid} hypot(off_i - def_j)` (or `null` if `off_i` or `defense_valid` missing)
- **`max_openness_m`**: maximum non-null value in `nearest_defender_m` + **`most_open_slot`** (`0..4`)
- **`avg_openness_m`**: mean of non-null `nearest_defender_m`
- **`missing_count`**: count of `null` entries among the 10 players in that frame

---

## 5. Backend REST API Contract (`http://127.0.0.1:8000/api`)

All responses MUST set header `X-Process-Time-Ms` for transparent latency tracking.

1. **`GET /api/health`**
   - Returns `{ status, dataset_source, is_synthetic, model_name, model_checkpoint, scene_count, job_count, review_count, benchmark, caveat, read_only }`
   - `read_only` is `true` when `COURTLAB_READ_ONLY` is set. Clients treat a missing field as `false`.

2. **`GET /api/filters`**
   - Returns `{ games: string[], teams: string[], actions: ["pass","drive","shot"], periods: int[], regions: string[], outcomes: string[], total_scenes: int }`

3. **`GET /api/scenes`**
   - Query params: `game_id?`, `off_team_id?`, `action?` (`pass|drive|shot`), `period?`, `has_screen?` (`bool`), `region?`, `outcome?`, `job_id?`, `sort_by?` (`default|drive_score|openness|ade`), `limit` (default `50`, max `300`), `offset` (default `0`).
   - Returns `{ total: int, items: SceneSummary[] }`.
   - `SceneSummary` includes: `id`, `action`, `scores`, `policy_scores`, `actor_probs`, `actual_actor_slot`, `anchor_metrics` (`attack_width_m`, `defense_width_m`, `max_openness_m`, `most_open_slot`), `meta`, `has_history`, `has_multi_mode`.

4. **`GET /api/scenes/{scene_id:path}`**
   - Note: `scene_id` contains slashes (e.g. `179612/chance-179612-1-4/1025`), so use FastAPI `:path` parameter!
   - Optional query param: `job_id?` (look up inside an uploaded job first).
   - Returns full `SceneDetail` including `history`, `actual`, `paths`, `mode_weights`, `all_mode_paths`, `actor_probs`, `actual_actor_slot`, `similar_ids`, `meta`, and precomputed `frame_metrics` (`actual_metrics`, `path_metrics: { pass, drive, shot }`).

5. **`GET /api/scenes/{scene_id:path}/similar`**
   - Query param: `top_k` (default `3`, max `5`), `prefer_contrast` (default `true`).
   - Returns `{ query_scene_id, matches: [{ id, similarity, action, contrast_reason, scene: SceneDetail }] }`.

6. **`GET /api/stats/summary`**
   - Same filter params as `/api/scenes` (`game_id`, `off_team_id`, `action`, `period`, `has_screen`, `region`, `outcome`, `job_id`).
   - Returns transparent statistics with explicit denominator & units:
     ```json
     {
       "total_scenes": 200,
       "denominator_label": "Eligible 5Hz pre-event windows (t = -2.0s..+1.0s, 10 players visible at anchor)",
       "low_sample_warning": false,
       "missing_history_rate": 0.012,
       "missing_future_rate": 0.008,
       "avg_attack_width_m": 10.42,
       "avg_defense_width_m": 8.91,
       "avg_max_openness_m": 3.45,
       "avg_observed_ade_m": 0.331,
       "avg_cv_ade_m": 0.456,
       "by_action": [
         {"action": "pass", "count": 90, "share": 0.45, "avg_attack_width_m": 10.6, "avg_max_openness_m": 3.5, "avg_ade_m": 0.32}
       ],
       "methodology_note": "..."
     }
     ```

7. **`GET /api/stats/events`**
   - Same filter params as `/api/scenes`.
   - Returns Hooplark-style spatial court points for interactive map clicking:
     `{ total: int, points: [{ id, action, x, y, outcome, pts_scored, has_screen, max_openness_m, game_id, period, game_clock }] }`.

8. **`POST /api/jobs`** & **`GET /api/jobs/{job_id}`** (Server job boundary from `CONTRACT.md` / `MODEL_SPEC.md`)
   - `POST /api/jobs`: Accepts JSON body `{ title?: str, source_type: "scenes_json" | "video_json", payload: dict }` (validates `CONTRACT.md` v1 schema: `version == 1`, `scenes` array, `actual` 1 or 6 frames × 10 × 2, `paths` 3 × 5 × 10 × 2).
   - If `scenes` is empty, creates job with `status: "review_pending"` (per `CONTRACT.md`: *"빈 결과는 검토 대기로 보낸다"*). Otherwise `status: "completed"`.
   - Returns `{ job_id, title, status, source_type, scene_count, created_at, expires_at, error }`.
   - `GET /api/jobs` lists all jobs; `GET /api/jobs/{job_id}` inspects one job (plus its `scene_ids`).
   - Jobs live in memory for 24 hours. At `COURTLAB_MAX_JOBS` the oldest job is dropped to make room.

9. **`GET /api/reviews`**, **`POST /api/reviews`**, **`DELETE /api/reviews/{review_id}`**, **`GET /api/reviews/export`**
   - Saves A/B tactical comparisons & coach memos (`review.json` compatible + A/B extension):
     ```json
     {
       "id": "rev_...",
       "scene_id": "179612/chance-179612-1-4/1025",
       "mode": "drive",
       "compare_mode": "pass",
       "step": 3,
       "question": "돌파 직전 반대편 공격수에게 어느 정도의 공간이 있었는가?",
       "note": "약사이드 윙이 4.1m 여유, 패스 전환 시 수비 폭 1.3m 확장",
       "metrics_snapshot": {"attack_width_a": 11.2, "attack_width_b": 12.5, "max_openness_a": 3.8, "max_openness_b": 4.4},
       "elapsed_sec": 74.2,
       "created_at": "2026-12-28T..."
     }
     ```
   - `GET /api/reviews/export` downloads standard `CONTRACT.md` v1 `review.json` format (`{ id, mode, step, note }` or list of reviews).
   - `POST /api/reviews` answers `429` once `COURTLAB_MAX_REVIEWS` notes are stored. Existing notes are never dropped.

### Deployment limits

`backend/app/config.py` reads these once at startup. An invalid value stops the server from starting.

| Variable | Default | Effect |
|---|---|---|
| `COURTLAB_READ_ONLY` | `false` | Every API write answers `403` |
| `COURTLAB_MAX_UPLOAD_BYTES` | `15728640` | Larger `POST /api/jobs` bodies answer `413`. Other writes have a fixed 256 KB limit |
| `COURTLAB_MAX_JOBS` | `20` | Imported files kept in memory, oldest dropped first |
| `COURTLAB_MAX_REVIEWS` | `200` | Stored notes, then `429` |
| `COURTLAB_ALLOWED_ORIGINS` | empty | Comma-separated CORS origins, on top of `localhost` and `127.0.0.1` |

`WriteGuard` (`backend/app/guard.py`) is ASGI middleware, so it refuses a write before FastAPI reads the body. It checks `Content-Length` and also counts the bytes that arrive, for chunked uploads. The API has no accounts: CORS limits which web pages may call it, not who. Public servers should be read-only.

`COURTLAB_PUBLIC_URL` is a frontend build variable. It makes the `og:image` and `twitter:image` URLs absolute.

---

## 6. Frontend UX Requirements (Confluence `01~03` + `98580`)

1. **Playbook theme:** Offense is drawn as O (the ball carrier in orange), defense as X. A pass is a dashed line, a drive a zigzag, a shot a double line. Colors live in `frontend/src/index.css` with a light and a dark set, the font is Archivo. `/` is the public play page and `/studio` is the analyst studio described below.
   - **Languages:** `en` (default), `ko`, `es`, `ja`, `zh` in `frontend/src/lib/locales/`. The type of `en.ts` makes a missing key a build error. The choice is kept in `localStorage`. The API and the scene files keep their fixed Korean and English sentences (caveat, contrast reasons, denominator, methodology, regions, outcomes). `frontend/src/lib/serverCopy.ts` and `playCopy.ts` translate the known ones and show anything else as it came, so **when such a sentence changes in `backend/app/store.py` or the exporter, update the matching pattern there**.
   - **Small screens:** `/` is one column in portrait and puts the court beside the answers in landscape (the `stack`, `short` and `compact` variants in `index.css`). Below 1024px `/studio` shows one panel at a time, picked with `StudioTabs`.
   - **Session score:** `lib/session.ts` keeps correct calls, streak and best streak in `sessionStorage`. Only the first call on each play counts.
   - **PNG card:** `lib/shareCard.ts` draws a 1080×1350 card on a `<canvas>` from the same geometry as the page (`lib/court.ts`), in the current theme and language. It includes the note that a model score is not the odds of scoring. Touch devices get `navigator.share`, others a download.
   - **Read-only servers:** importing, saving and deleting are disabled, with a localized notice.
2. **3-Minute Demo Flow:**
   - Top bar: CourtLab branding (`logo.svg`), dataset & `WM-03 B_rel512` status badge, **3-Minute Demo Timer**, **Fan Mode ("결과 가리기")** toggle, **JSON 업로드 (`scenes.json`/`video.json`)** button, **A/B 메모함** badge.
   - Left column (**Scene Explorer & Hooplark Spatial Map**): Game / Action (`pass|drive|shot`) / Period / Screen filter pills + compact interactive 28×15m spatial event map (click dot → open scene) + filterable possession list with transparent $N$ & missingness badges.
   - Center column (**28 × 15 m FIBA Tactical Court**):
     - Crisp SVG hardwood court with accurate FIBA lines (`28×15m`).
     - Mode tabs: `관측 (Actual)` | `패스 (Pass)` | `돌파 (Drive)` | `슛 (Shot)` + **A/B Overlay Toggle** (compare two modes simultaneously on court!).
     - Visual layers toggle: `2초 과거 이력(-2s..0s)`, `4-모드 불확실성 팬`, `공격 주체 예측 (B_rel512)`, `최근접 수비선`, `관측 공백(Missing)` highlight.
     - Explicit data-type legend & badges separating: **[관측 Actual]** / **[유사 사례 Similar Real]** / **[가정 경로 B_rel512]** / **[관측 공백 Occluded]**.
     - Playback controls (`Space` play/pause, `←/→` step 0.2s, `1/2/3/4` switch Actual/Pass/Drive/Shot, speed `0.5× / 1×`).
   - Right column (**Spacing Telemetry, Guardrails & A/B Coach Notes**):
     - Real-time spacing metrics at current step (Attack Width, Defense Width, Max Openness + Most Open Attacker, Per-Attacker Nearest Defender bars) with **Delta vs Actual** when viewing a hypothetical mode.
     - Model probability card clearly separating **관측 분류 점수 (Raw Scores)** vs **후보 순위 (Prior-Adjusted)** + explicit non-causal guardrail disclaimer (*"득점 확률·최선의 선택이 아닌 0.2초 전 관측 기반 경로 탐색용"*).
     - **Similar Past Real Case** switcher (Top-3 real ACB scenes with similar setup & contrasting action — side-by-side mini-court or jump-to-scene).
     - **A/B Save & Coach Note** panel with default Dec 29 demo prompt (*"돌파 직전 반대편 공격수에게 어느 정도의 공간이 있었는가?"*), Save to backend, and `review.json` download.
     - Bottom status bar showing live API latency (`p95 ms`), sample denominator, and missing observation rate.
