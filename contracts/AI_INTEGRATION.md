# `courtlab-ai` ↔ `courtlab-studio` 연동 규약

`basketballCourtLab` 조직은 **모델 연구·학습 저장소**와 **웹 서비스·배포 저장소**를 분리해 팀원 간 충돌 없이 병렬 개발합니다.

## 1. 저장소 역할 경계

| 저장소 | 담당 범위 | 포함되는 자산 | 포함 금지 자산 |
|---|---|---|---|
| **`basketballCourtLab/courtlab-ai`** | AI 모델 연구·학습·평가·비전 추적 (`world_model.py`, `wm03.py`, `vision.py`) | 학습/평가/추적 코드, `CONTRACT.md`, 실험 리포트 (`WM02/WM03`) | 웹 백엔드/프론트 코드, 원시 트래킹, `*.pt` |
| **`basketballCourtLab/courtlab-studio`** *(본 저장소)* | 웹 백엔드(FastAPI), 프론트엔드(React), 배포 데이터 번들, Docker/Codespaces/CI | `backend/`, `frontend/`, `contracts/`, 검증된 배포용 `data/*.json`, `data/manifest.json`, Docker/CI | 원시 `*.jsonl.gz`, 체크포인트 `*.pt`, 원본 영상 `*.mp4`, 인증 키 |

## 2. 데이터 인계 파이프라인 (Offline Artifact Handoff)

웹 서비스 런타임에는 **PyTorch / GPU 의존성을 두지 않으며**, `courtlab-ai`가 GPU 서버(`knsw`)에서 추론해 내보낸 **`CONTRACT v1` 호환 JSON 번들**을 경계로 연동합니다.

```
[basketballCourtLab/courtlab-ai] (GPU 서버 knsw)
  ├── wm03.py / world_model.py  ──▶  scripts/export_wm03_scenes.py  ──▶  acb_b_rel512_scenes.json
  └── vision.py + world_model.py --video  ────────────────────────────▶  video.json
                                                                              │
                                               scripts/sync_from_courtlab_ai.py (스키마 검증 + SHA-256)
                                                                              ▼
[basketballCourtLab/courtlab-studio]
  ├── data/manifest.json                (출처 커밋, 모델 버전, 체크포인트명, 해시 기록)
  ├── data/acb_b_rel512_scenes.json     (배포 기본 데이터 번들)
  ├── POST /api/jobs                    (실시간 scenes.json / video.json 업로드 및 검토 대기 큐)
  └── GET /api/reviews/export           (review.json 내보내기 → 코치 피드백 환류)
```

## 3. 모델 업데이트 시 연동 절차

1. `courtlab-ai`에서 새 모델(예: `WM-03` 후속 또는 `WM-04`) 학습이 완료되면 `gpu-server`에서 장면 번들을 추출합니다:
   ```bash
   python scripts/export_wm03_scenes.py \
     --source ~/courtlab-runs/wm-full-01/data \
     --checkpoint ~/courtlab-runs/wm-03/<NEW_CKPT>.pt \
     --run-meta ~/courtlab-runs/wm-03/<NEW_META>.json \
     --output /tmp/new_scenes.json
   ```
2. 본 저장소(`courtlab-studio`)에서 검증·동기화 스크립트를 실행합니다:
   ```bash
   python scripts/sync_from_courtlab_ai.py \
     --input /tmp/new_scenes.json \
     --target data/acb_b_rel512_scenes.json \
     --ai-commit <courtlab-ai-git-sha>
   ```
3. `sync_from_courtlab_ai.py`가 `contracts/scene_v1.schema.json` 핵심 불변식(좌표 finite/null, `paths` 3×5×10×2, `actual` 1 또는 6프레임)을 검증하고 `data/manifest.json`의 SHA-256과 메타데이터를 자동 갱신합니다.
4. PR 생성 시 `.github/workflows/ci.yml`이 백엔드 테스트·프론트 빌드·데이터 매니페스트 무결성을 자동 검증합니다.

## 4. 향후 실시간 추론 서버 확장 포인트

추후 영상 업로드(`video.json` 자동 생성)나 실시간 경로 편집 추론이 필요해지면:
- `courtlab-ai`의 추론 워커(`vision.py` + `wm03.py`)를 별도 GPU 워커 서비스로 띄우고,
- `courtlab-studio/backend/app/routes/jobs.py`의 `POST /api/jobs`가 해당 워커에 비동기 작업을 위임한 뒤 완료된 `video.json`을 저장하는 구조로 확장할 수 있습니다 (`job_id` 인터페이스가 이미 준비되어 있음).
