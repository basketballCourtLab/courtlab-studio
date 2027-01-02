# CourtLab Studio (`courtlab-studio`)

코치용 농구 경기 영상 분석 프로토타입입니다. 첫 화면에서 두 가지를 함께 제공합니다.

- **전술 데모 (로그인 불필요):** 직접 창작한 가상 경기 장면 3개를 2D 코트에서 재생합니다. 실제 팀·선수·트래킹 데이터는 쓰지 않습니다. 원하는 순간에 "패스·돌파·슛했다면?"을 고르면 규칙으로 계산한 1초 뒤 움직임과 수비 거리 변화를 보여줍니다(득점 확률이 아님).
- **코치 작업 공간 (로그인):** 경기 영상(`.mp4`, 최대 30초·100 MB)을 업로드하면 **영상 재생 + 2D FIBA 코트 동기화 + 시점 메모**를 한 화면에서 검토할 수 있습니다.

> 기본 분석 모드는 `mock`입니다. 업로드한 영상의 형식과 길이는 실제로 검사하지만 선수 좌표는 **합성 데이터**입니다. 실제 분석에는 외부 `courtlab-ai` 명령을 연결하세요([환경 변수](#5-환경-변수) 참고).

### WM-09 기준

`basketballCourtLab/courtlab-ai`의 WM-09 결론에 따라 **서비스 기본값을 유지**합니다.

- 선수가 가려진 구간은 위치를 추정해 채우지 않고 `review_required`와 `metrics: null`로 표시합니다.
- 검증되지 않은 공 좌표는 `ball_status: "unverified_hidden"`으로 두고 화면에 그리지 않습니다.
- Transformer 사후 연결은 선택 옵션이며 기본으로 꺼져 있습니다.

공개 데모의 좌표는 직접 창작한 가상 데이터이며 WM-09 비전 모델의 출력이 아닙니다. 업로드 영상의 분석 성능을 보여 주는 자료로 쓰지 마세요.

구조는 [ARCHITECTURE.md](ARCHITECTURE.md), AI 워커 연동은 [contracts/AI_INTEGRATION.md](contracts/AI_INTEGRATION.md), 데이터 사용 범위와 What-if 모델 기준은 [contracts/DATASET_AND_WHATIF_STRATEGY.md](contracts/DATASET_AND_WHATIF_STRATEGY.md)를 참고하세요.

---

## 1. 실행 방법

### 로컬 개발

Python 3.13, Node.js 22, ffmpeg(`ffprobe` 포함)가 필요합니다. 터미널 두 개에서 각각 실행하세요.

```bash
# 1) Backend: http://127.0.0.1:8000
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

```bash
# 2) Frontend: http://localhost:5173 (/api는 :8000으로 프록시)
cd frontend
npm ci && npm run dev
```

### Docker Compose

```bash
docker compose up --build
```

웹은 `http://localhost:5173`, API는 `http://localhost:8000`에서 열립니다.

### 단일 컨테이너

```bash
docker build -t courtlab-studio .
docker run -p 8000:8000 courtlab-studio
```

웹과 API가 모두 `http://localhost:8000`에서 열립니다.

### 검사

```bash
# 저장소 루트에서, 백엔드 가상환경을 켠 상태로
PYTHONPATH=backend pytest backend/tests -v
(cd frontend && npx tsc --noEmit && npm run build)
```

---

## 2. 데모 코치 계정

서버가 시작될 때 아래 계정이 없으면 자동으로 만듭니다.

| 이메일 | 비밀번호 | 비고 |
|---|---|---|
| `coach@courtlab.local` | `courtlab-demo` | 기본 데모 코치 (합성 샘플 Job 포함) |
| `coach-b@courtlab.local` | `courtlab-demo` | 계정 간 데이터 격리 확인용 |

비밀번호가 공개되어 있으므로 실제 경기 영상을 다루는 공개 서버에서는 이 계정을 그대로 쓰지 마세요.

---

## 3. 데모 데이터

### 공개 데모

팀·선수·움직임을 모두 직접 창작해 권리 문제가 없는 가상 장면입니다(`data_source: "fictional_curated_demo"`). `data/demos/public_allowlist.json`에 있고 `data_source`가 `fictional_curated_demo` 또는 `synthetic`인 데모만 공개합니다. 허용 목록 파일이 없거나 잘못되면 데모를 하나도 제공하지 않습니다.

| 데모 ID | 장면 |
|---|---|
| `curated-pick-and-roll` | 하이 픽앤롤 |
| `curated-weakside-kickout` | 약측 킥아웃 |
| `curated-transition-split` | 세컨더리 브레이크 |

다시 만들려면 아래 명령을 실행하고 백엔드를 재시작하세요. Python 표준 라이브러리만 사용하며, 영상은 만들지 않습니다.

```bash
python3 scripts/build_curated_demos.py
```

### NBA SportVU 데모 (내부 전용)

[`linouk23/NBA-Player-Movements`](https://github.com/linouk23/NBA-Player-Movements) 기반 데모는 내부 실험에만 사용합니다. 공개 API, GitHub Pages 번들, Docker 이미지(루트 `Dockerfile`, `backend/Dockerfile`)에서 제외되며 허용 목록에 추가하면 안 됩니다.

| 데모 ID | 경기 |
|---|---|
| `nba-2015-xmas-cle-gsw` | 2015 크리스마스 · CLE @ GSW |
| `nba-2016-gsw-cle` | 73승 워리어스 원정 · GSW @ CLE |
| `nba-2015-xmas-sas-hou` | 2015 크리스마스 · SAS @ HOU |
| `nba-2015-xmas-lac-lal` | 코비 마지막 크리스마스 · LAC @ LAL |

`scripts/build_nba_demos.py`가 25 Hz 원본을 5 Hz(200 ms)로 줄이고, `94×50 ft` 코트 좌표를 FIBA `28×15 m`로 정규화하고, 같은 좌표로 25fps 프리뷰 MP4를 렌더링합니다. 중계 영상은 포함하지 않습니다.

기본 출력 위치는 Git에서 제외된 `data/internal/nba-demos`입니다. `--out`으로 바꿀 수 있지만 공개 디렉터리인 `data/demos`는 거부합니다. ffmpeg와 `.7z`를 풀 수 있는 `tar`가 필요합니다. 영상 렌더링은 macOS의 Arial Bold 글꼴을 사용하므로 macOS에서 실행하세요.

```bash
python3 -m venv /tmp/courtlab-demo-render-venv
/tmp/courtlab-demo-render-venv/bin/pip install pillow
/tmp/courtlab-demo-render-venv/bin/python -I scripts/build_nba_demos.py
```

- 결과는 `--out` 디렉터리에 `catalog.json`, `{id}/result.json`, `{id}/notes.json`, `videos/{id}.mp4`로 저장됩니다.
- 원본 아카이브는 저장소 밖 `/tmp/nba-sportvu-cache`에 보관됩니다. `--cache`로 위치를 바꿀 수 있습니다.
- `--skip-video`를 붙이면 JSON만 다시 만듭니다.

로컬에서 확인하려면 허용 목록 검사를 끄고 백엔드를 실행합니다. 공개 서버에서는 사용하지 마세요.

```bash
# 저장소 루트에서, 백엔드 가상환경을 켠 상태로
COURTLAB_ALLOW_UNRESTRICTED_DEMOS=true COURTLAB_DEMO_DIR=data/internal/nba-demos \
  uvicorn app.main:app --app-dir backend --port 8000
```

### 라이선스를 확보한 영상 연결

영상을 `{데모 ID}.mp4`로 저장하고 해당 디렉터리를 `COURTLAB_DEMO_VIDEOS_DIR`로 지정합니다. 파일이 없는 데모는 영상 없이 좌표만 재생합니다. 시간 보정 기능은 없으므로 영상의 시작 시점과 길이를 데모 포제션에 맞춰 잘라 두어야 합니다.

```bash
COURTLAB_DEMO_VIDEOS_DIR=/path/to/licensed-clips uvicorn app.main:app --port 8000
```

---

## 4. API 엔드포인트

데모와 Job API의 스펙은 [`contracts/prototype_openapi.json`](contracts/prototype_openapi.json)에 있습니다.

### 공개 데모 API (비로그인, 읽기 전용)

| 메서드 & 경로 | 설명 |
|---|---|
| `GET /api/demos` | 허용 목록에 있는 데모 목록 |
| `GET /api/demos/{id}/result` | 2D 코트 트래킹 결과(`Result` 스키마) |
| `GET /api/demos/{id}/notes` | 예시 전술 메모 |
| `GET /api/demos/{id}/video` | 데모 영상 스트리밍 (HTTP `Range` 지원, 영상이 없으면 `404`) |

데모 화면에서 직접 쓴 메모는 서버로 보내지 않으며 새로고침하면 사라집니다.

### 인증 코치 API (세션 쿠키 필요)

| 메서드 & 경로 | 설명 |
|---|---|
| `POST /api/auth/login` | 로그인, 세션 쿠키 발급 (로그인 전 호출 가능) |
| `POST /api/auth/logout` · `GET /api/auth/me` | 로그아웃 / 현재 사용자 조회 |
| `GET /api/jobs` · `POST /api/jobs` | 내 분석 Job 목록 조회 / `.mp4` 업로드 및 분석 요청 |
| `GET /api/jobs/{id}` | Job 상태 조회 |
| `GET /api/jobs/{id}/result` | 분석 결과(`Result` 스키마) 조회 |
| `GET /api/jobs/{id}/notes` · `POST /api/jobs/{id}/notes` | 시점 메모 조회 / 작성 |
| `GET /api/jobs/{id}/video` | 업로드 영상 스트리밍 (HTTP `Range` 지원) |

다른 코치의 Job에 접근하면 존재하지 않는 Job과 똑같이 `404`를 반환합니다.

### 서버 상태

| 메서드 & 경로 | 설명 |
|---|---|
| `GET /api/health` | 서버 상태, 워커 모드, WM-09 기준과 사후 연결 설정, 불러온 데모 수 (비로그인) |

---

## 5. 환경 변수

| 환경 변수 | 기본값 | 설명 |
|---|---|---|
| `COURTLAB_WORKER_MODE` | `mock` | 분석 워커 모드 (`mock` 또는 외부 CLI 연동용 `command`) |
| `COURTLAB_WORKER_COMMAND` | 없음 | `command` 모드에서 실행할 명령 템플릿 (`{video}`, `{output}`, `{post_link}` 치환). 비어 있으면 작업이 `analysis_failed`로 실패하며 `mock`으로 대체하지 않음 |
| `COURTLAB_WM09_POST_LINK` | `false` | 외부 분석 명령에 WM-09 사후 연결(`--post-link`)을 요청. `mock` 모드에는 영향 없음 |
| `COURTLAB_DEMO_DIR` | `data/demos` | 공개 데모 데이터 디렉터리 |
| `COURTLAB_DEMO_ALLOWLIST_PATH` | 없음 | 공개 데모 허용 목록 파일. 비어 있으면 데모 디렉터리의 `public_allowlist.json`을 사용. 파일이 없거나 잘못되었거나 `allow_unconfirmed_third_party_assets`가 `true`이면 데모를 제공하지 않음 |
| `COURTLAB_ALLOW_UNRESTRICTED_DEMOS` | `false` | **로컬 개발·테스트 전용.** 허용 목록 파일 없이도 데모를 불러오고 `data_source` 제한을 적용하지 않음. 공개 서버에서는 켜지 말 것 |
| `COURTLAB_DEMO_VIDEOS_DIR` | 없음 | 데모 영상을 먼저 찾을 디렉터리 (`{데모 ID}.mp4`) |
| `COURTLAB_DEMO_VIDEO_PATH` | 없음 | 로그인 후 보이는 합성 샘플 Job에 연결할 `.mp4` 파일 경로 (공개 데모와 무관) |
| `COURTLAB_FIXTURE_PATH` | `data/fixtures/demo_job_result.json` | 합성 샘플 Job의 결과 파일 |
| `COURTLAB_DB_PATH` | `data/courtlab.db` | SQLite 데이터베이스 파일 경로 |
| `COURTLAB_STORAGE_DIR` | `data/storage` | 업로드 영상과 분석 결과 저장 디렉터리 |
| `COURTLAB_MAX_UPLOAD_BYTES` | `100000000` (100 MB) | 최대 업로드 바이트 (`frontend/nginx.conf`의 한도는 `105m`) |
| `COURTLAB_MAX_DURATION_MS` | `30000` | 최대 영상 길이(ms). 결과 스키마의 상한도 30초이므로 더 늘릴 수 없음 |
| `COURTLAB_SESSION_TTL_HOURS` | `168` | 로그인 유지 시간 |
| `COURTLAB_COOKIE_SECURE` | `false` | 세션 쿠키를 HTTPS로만 전송. HTTPS로 배포할 때 `true`로 설정 |
| `COURTLAB_ALLOWED_ORIGINS` | 없음 | 추가로 허용할 CORS 출처(쉼표 구분) |
| `COURTLAB_PUBLIC_URL` | 없음 | 프런트엔드 **빌드** 변수. 링크 미리보기 이미지의 절대 URL에 사용 |

`docker-compose.yml`은 일부 변수만 컨테이너에 전달합니다. `COURTLAB_DEMO_VIDEOS_DIR`처럼 목록에 없는 변수는 `environment`에 추가하고, 필요한 디렉터리는 볼륨으로 연결하세요.
