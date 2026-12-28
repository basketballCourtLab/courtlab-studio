# CourtLab • Possession Studio

5v5 농구 공격권 전술 탐색 및 행동 조건부(Pass · Drive · Shot) 1초 전개 비교 프로토타입입니다.  
Confluence `PlayIf / CourtLab (01~10)` 및 `basketballCourtLab/courtlab-ai` (`CONTRACT.md`, `WM-03 B_rel512`) 규격을 기반으로 제작되었습니다.

## 주요 기능

- **Hooplark형 공격권 탐색:** 경기·행동(`pass/drive/shot`)·쿼터·스크린 유무 필터 및 28×15m 코트 공간 이벤트 맵 클릭 탐색
- **5v5 FIBA 코트 리플레이 (28×15m, 5Hz):** 과거 2초(`-2.0s..0.0s`) + 미래 1초(`0.0s..+1.0s`) 재생, `관측(Actual)` vs `패스/돌파/슛` 가정 경로 및 A/B 동시 오버레이
- **WM-03 `B_rel512` 월드 모델 연동:** 13.57M 파라미터 관계형 월드 모델의 행동별 4-모드 궤적, 공격 주체 예측(정확도 58.4%), 후보 순위(Prior-Adjusted) vs 원 확률 분리 표시
- **데이터 유형 엄격 분리:** `실제 관측(Actual)` · `유사 과거 실사례(Similar Real)` · `모델 가정 경로(Hypothetical)` · `관측 공백(Missing/Occluded)` 시각적 구분
- **투명한 공간 지표 & 코치 메모:** 공격 폭·수비 폭·공격수별 최근접 수비 거리(m) 실시간 계산, 분모·표본 수($N$)·미관측률 공개, A/B 비교 및 `review.json` 저장
- **CONTRACT v1 호환 업로드:** `courtlab-ai`의 `scenes.json` / `video.json`을 `/api/jobs`로 직접 업로드·검증(빈 결과는 `review_pending` 분리)
- **팬 모드 & 3분 데모 타이머:** 실제 행동·결과 가리기 및 12/29 데모 평가 지표(탐색 시간, 웹 지연 p95) 기록

## 모델 성능 요약 (WM-03 8경기 4-Fold CV)

| 모델 | Params | 크기 | GPU p95 | Top ADE ↓ | Top FDE ↓ | 돌파 주체 ADE ↓ | Drive AP ↑ | 주체 Acc ↑ | Brier ↓ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 등속 기준선 (CV) | — | — | — | 0.4586 m | 0.9465 m | 0.9227 m | — | — | — |
| WM-03 `A_world` | 852K | 3.27 MB | 1.35 ms | 0.3519 m | 0.7008 m | 0.7144 m | 0.1883 | — | 0.4465 |
| **WM-03 `B_rel512`** | **13.57M** | **51.78 MB** | **1.88 ms** | **0.3296 m** | **0.6443 m** | **0.6630 m** | **0.2940** | **58.35%** | **0.3882** |

## 실행 방법

### 1. 백엔드 실행 (FastAPI)

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

> 기본으로 `data/acb_b_rel512_scenes.json`(로컬 추출 실데이터)을 로드하며, 파일이 없을 경우 Git에 포함된 합성 픽스처 `data/sample_scenes.json`으로 자동 폴백합니다.

### 2. 프론트엔드 실행 (Vite + React)

```bash
cd frontend
npm install
npm run dev
```

브라우저에서 `http://localhost:5173` 접속 (`/api`는 `localhost:8000`으로 프록시됩니다).

### 3. 실데이터 추출 (`gpu-server` / `WM-03 B_rel512`)

원본 SkillCorner 트래킹 데이터 및 모델 체크포인트(`*.pt`)는 데이터 정책상 Git에 포함하지 않습니다.  
`gpu-server`에서 아래 스크립트로 `CONTRACT v1` 호환 실측 장면 JSON을 생성해 `data/acb_b_rel512_scenes.json`에 배치할 수 있습니다.

```bash
python scripts/export_wm03_scenes.py \
  --source ~/courtlab-runs/wm-full-01/data \
  --checkpoint ~/courtlab-runs/wm-03/B_rel512_f0_s29_final.pt \
  --run-meta ~/courtlab-runs/wm-03/B_rel512_f0_s29.json \
  --output acb_b_rel512_scenes.json
```

## 데이터·보안 원칙

- 원시 트래킹 파일(`*.jsonl.gz`), 체크포인트(`*.pt`), 영상/프레임, 인증 정보는 `.gitignore`로 엄격히 차단합니다.
- 모델의 행동 점수는 이벤트 0.2초 전 관측 기반 분류 점수이며, 득점 확률·승률·최선의 선택 추천으로 해석하지 않습니다.
