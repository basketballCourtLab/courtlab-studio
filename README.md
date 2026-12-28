# CourtLab • Possession Studio (`courtlab-studio`)

5v5 농구 공격권 전술 탐색 및 행동 조건부(`pass` · `drive` · `shot`) 1초 전개 비교 웹 서비스·배포 저장소입니다.  
AI 학습·평가 전담 저장소 [`basketballCourtLab/courtlab-ai`](https://github.com/basketballCourtLab/courtlab-ai)와 `CONTRACT v1` 스키마 경계로 분리·연동됩니다.

---

## 1. 조직 저장소 & 워크스페이스 구조

```text
basketballCourtLab/
├── courtlab-ai/                         # [AI 전담] 모델 학습·평가·비전 추적 (WM-01/02/03, vision.py)
└── courtlab-studio/                     # [본 저장소] 웹 백엔드·프론트엔드·배포 데이터·Docker/Codespaces
    ├── backend/                         # FastAPI REST API + 공간 지표 + Job/Review 서비스 (+ Dockerfile)
    ├── frontend/                        # React 19 + TypeScript + Vite + Tailwind v4 SPA (+ Dockerfile/Nginx)
    ├── contracts/                       # courtlab-ai ↔ courtlab-studio JSON 스키마 및 연동 규약
    │   ├── scene_v1.schema.json
    │   └── AI_INTEGRATION.md
    ├── data/                            # 배포용 익명화 장면 번들 (원시 트래킹·*.pt 제외)
    │   ├── manifest.json                # 출처 커밋·모델·SHA-256 무결성 매니페스트
    │   ├── acb_b_rel512_scenes.json     # 실측 WM-03 B_rel512 210장면 (pass 70 / drive 70 / shot 70)
    │   └── sample_scenes.json           # 합성 픽스처 12장면 (CI/스모크 테스트용)
    ├── scripts/
    │   ├── export_wm03_scenes.py        # gpu-server에서 WM-03 체크포인트로 장면 번들 추출
    │   └── sync_from_courtlab_ai.py     # CONTRACT v1 검증 + data/manifest.json 갱신 (CI 연동)
    ├── .devcontainer/devcontainer.json  # GitHub Codespaces 원클릭 개발 환경 (Python 3.13 + Node 22)
    ├── .github/workflows/ci.yml         # 데이터 계약 검증 + 백엔드 테스트 + 프론트 빌드 CI
    ├── Dockerfile                       # 단일 컨테이너 풀스택 프로덕션 배포용
    └── docker-compose.yml               # 백엔드(:8000) / 프론트엔드(:5173) 분리 컨테이너 구성
```

---

## 2. 기술 스택

| 영역 | 기술 스택 | 비고 |
|---|---|---|
| **Backend (`backend/`)** | **Python 3.13**, **FastAPI**, **Uvicorn**, **Pydantic v2**, `pytest` + `httpx` | 웹 런타임에 PyTorch/GPU 의존성 없음 (추론 완료된 `CONTRACT v1` 번들 서빙, 응답 <5ms) |
| **Frontend (`frontend/`)** | **React 19**, **TypeScript 5.8**, **Vite 6**, **Tailwind CSS v4**, **Lucide React**, **Pure SVG 28×15m FIBA 코트** | 경량 SPA 번들(`~96 KB` gzip), 영어 UI, 라이트/다크 테마, 작전판 O/X 표기, 단축키(`Space/←/→/1-4/F`) |
| **AI 연동 (`contracts/`)** | **`WM-03 B_rel512`** (`13.57M`, CV ADE `0.3296m`, 주체 예측 `58.4%`) | `courtlab-ai`에서 GPU 추출 → `sync_from_courtlab_ai.py` 검증 → `data/manifest.json` 기록 |
| **배포 / 개발환경** | **Docker** (단일/분리 Dockerfile + `docker-compose.yml`), **GitHub Codespaces** (`.devcontainer`), **GitHub Actions CI** | Render / Fly.io / Cloud Run / Railway에 루트 `Dockerfile`로 바로 배포 가능 |

---

## 3. 실행 방법

### 로컬 개발 (백엔드 / 프론트엔드 분리 실행)

```bash
# 1) Backend (http://127.0.0.1:8000)
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000

# 2) Frontend (http://localhost:5173, /api -> :8000 프록시)
cd frontend
npm ci && npm run dev
```

| 경로 | 화면 |
|---|---|
| `/` | 플레이 페이지: 장면을 보고 pass·drive·shoot를 고른 뒤 실제 결과와 모델 경로를 비교 (`/?play=<scene id>`로 특정 장면 열기) |
| `/studio` | 분석용 스튜디오: 필터, A/B 비교, 레이어, 메모, JSON 가져오기 |

### Docker Compose (백엔드·프론트엔드 컨테이너 분리)

```bash
docker compose up --build
```

### 단일 컨테이너 프로덕션 배포

```bash
docker build -t courtlab-studio .
docker run -p 8000:8000 courtlab-studio
```

### GitHub Codespaces

저장소에서 **Code → Codespaces → Create codespace on main**을 누르면 `.devcontainer/devcontainer.json`이 Python 3.13 + Node 22 환경과 의존성을 자동 설치하고 포트 `8000`(API)과 `5173`(UI)을 포워딩합니다.

---

## 4. `courtlab-ai` 새 모델 데이터 반영

자세한 연동 규약은 [contracts/AI_INTEGRATION.md](contracts/AI_INTEGRATION.md)와 [ARCHITECTURE.md](ARCHITECTURE.md)를 참고하세요.

```bash
# 1) 새 장면 JSON 검증 및 data/manifest.json 갱신
python scripts/sync_from_courtlab_ai.py \
  --input /path/to/exported_scenes.json \
  --target data/acb_b_rel512_scenes.json \
  --ai-commit <courtlab-ai-sha>

# 2) 매니페스트 및 스키마 무결성 검사 (CI 동일)
python scripts/sync_from_courtlab_ai.py --verify
```

---

## 5. 데이터·보안 원칙

- 원시 SkillCorner 트래킹 아카이브(`*.jsonl.gz`), 모델 체크포인트(`*.pt`), 원본 영상(`*.mp4`), 인증 정보는 `.gitignore`로 영구 차단합니다.
- `data/acb_b_rel512_scenes.json`은 비공개 조직 저장소 내 배포용 익명화 2D 좌표·예측 번들이며, 모델의 행동 점수는 이벤트 0.2초 전 관측 기반 분류 점수로서 득점 확률·승률·최선의 선택 추천으로 해석하지 않습니다.
