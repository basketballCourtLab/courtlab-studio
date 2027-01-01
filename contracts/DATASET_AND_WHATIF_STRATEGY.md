# 데이터셋 및 What-if 모델 전략

학습·평가 데이터의 사용 범위, What-if 모델 입출력, 공개 데모 기준을 정의합니다. 같은 값을 코드에서 쓸 때는 [`backend/app/whatif_strategy.py`](../backend/app/whatif_strategy.py)를 가져옵니다. API 필드는 [`prototype_openapi.json`](prototype_openapi.json)과 `backend/app/schemas.py`가 기준입니다.

레지스트리(`whatif_strategy.py`)는 기준을 선언할 뿐 실행 중에 강제되지 않습니다. 다음 항목은 코드로 구현되어 있습니다.

| 항목 | 구현 |
|---|---|
| 공개 데모 허용 목록 | `data/demos/public_allowlist.json`, `backend/app/demos.py`의 서버 검사 |
| 직접 창작한 가상 데모 3개 | `curated-pick-and-roll`, `curated-weakside-kickout`, `curated-transition-split` (`scripts/build_curated_demos.py`) |
| 허용 목록 기반 번들 | `scripts/build_pages.sh`, 루트 `Dockerfile` |
| ACB 어댑터, SportVU 정규화(내부 전용) | `backend/app/datasets/skillcorner_acb.py`, `backend/app/datasets/sportvu_norm.py` |
| 기준선과 관측 행동 평가 | `backend/app/whatif_eval.py` |
| 미검증 공 좌표 제거(예측 경로 포함) | `backend/app/worker.py` |

학습된 What-if 모델은 아직 없습니다. 공개 데모의 예측은 모두 `rule_based_rollout`입니다.

## 1. 주 데이터셋: SkillCorner ACB

| 항목 | 값 |
|---|---|
| 저장소 | `SkillCorner/opendata-basketball` |
| 범위 | 스페인 Liga ACB 2025–26, 10경기, 25 Hz 트래킹 |
| 이벤트 | `passes`, `drives`, `dribbles`, `shots` |
| 데이터셋 고정 커밋 | `SkillCorner/opendata-basketball@4bbed2e35e8fdd2cf083e8c8b280b3e5381a2c66` (`courtlab-ai/world_model.py`가 고정한 리비전이며 `courtlab-ai`의 커밋이 아님) |

분할 단위는 경기입니다. 한 경기의 프레임이나 포제션을 여러 분할에 나누어 넣지 않습니다. `validate_match_splits`로 중복 경기와 빈 분할을 검사합니다.

| 분할 | 경기 ID |
|---|---|
| Train | 114243, 114234, 114169, 114099, 114086, 178442 |
| Validation | 179612, 184439 |
| Test | 188630, 191313 |

주의 사항:

- `passes.toReceiverId`에는 의도한 리시버가 아니라 패스를 가로챈 수비수가 들어 있을 수 있습니다. 검증 없이 패스 대상 라벨로 쓰지 않습니다.
- 실측 위치와 외삽 위치를 구분해 전처리와 평가까지 유지합니다. `Result`로 변환할 때 외삽 위치를 남긴 프레임은 `review_required`와 `metrics: null`로 표시합니다.
- 이 데이터로 선수 개인의 플레이 스타일을 모델링하거나, 그런 기능이 있다고 표현하지 않습니다.

## 2. NBA SportVU: 내부 실험 전용

- 저장소: `linouk23/NBA-Player-Movements`
- 내부 실험에만 사용하며 공개 재배포는 허용하지 않습니다. 사용 전에 권한과 이용 조건을 확인합니다.
- 좌표는 94×50 ft에서 28×15 m로, 샘플링은 25 Hz에서 5 Hz로 변환합니다.
- **원본 좌표 규약이 ACB와 다릅니다.** SkillCorner는 코트 중앙이 원점인 피트 좌표이며, 어댑터는 `+y`(중계 카메라 기준 아래→위)를 그대로 둡니다. SportVU는 코트 모서리가 원점인 94×50 ft 좌표이며, 정규화할 때 `y_m = (0.5 - y_ft / 50.0) * 15.0`으로 `y` 부호를 반전합니다.
- **정규화한 두 데이터의 y축 방향이 일치하는지는 아직 확인되지 않았습니다.** 데이터를 합치기 전에 사이드라인 지형지물(벤치, 기록석 등)을 기준으로 각각의 방향을 검증하고, 추가 반전이 필요한지는 그 결과로 정합니다.

기존 NBA 데모 4개(`nba-*`)는 저장소의 `data/demos`에 내부용으로 남아 있습니다. 공개 카탈로그와 허용 목록에는 없으므로 `/api/demos/**`로 제공되지 않고, GitHub Pages 번들과 루트 `Dockerfile` 이미지에도 포함되지 않습니다.

> **남은 주의 사항:** Docker Compose용 `backend/Dockerfile`은 `data/` 전체를 복사하므로 NBA 파일이 이미지에 들어갑니다. 이 이미지는 로컬 개발에만 쓰고 공개 레지스트리에 올리지 않습니다.

## 3. 보조 영상 데이터셋

영상 추적 평가에만 사용하며, 5대5 학습 데이터를 대체하지 않습니다.

| 데이터셋 | 용도 | 제약 |
|---|---|---|
| TeamTrack (`AtomScott/TeamTrack`) | 영상 추적, 코트 투영 평가 | 사용 전 배포 라이선스, 동기화, 팀 라벨, 공 데이터 유무 확인 |
| TrackID3x3 (`open-starlab/TrackID3x3`, CC BY 4.0) | 선수 추적, 신원 연결 | 3대3 형식이므로 5대5 월드 모델과 호환되지 않음 |

## 4. 모델 입출력과 평가

| 항목 | 계약 |
|---|---|
| 입력 | 과거 2.0초, 5 Hz, 기준 시점을 포함한 11프레임 |
| 출력 | 미래 1.0초, 200 ms 간격 5프레임 (+0.2초 ~ +1.0초) |
| 행동 | `pass`, `drive`, `shot` |
| 기준선 | `constant_velocity`, `rule_based_rollout` |

선택 필드가 없는 기존 JSON도 유효합니다.

- `Prediction.prediction_source`: `validated_model` 또는 `rule_based_rollout`. 생략하면 `rule_based_rollout`이며, 검증을 마친 모델의 출력에만 `validated_model`을 명시합니다.
- `PredictionPath.target_player_id`: 패스 대상 선수. 신뢰할 수 있는 라벨과 모델 지원이 모두 있을 때만 채웁니다.
- `PredictionPath.ball_positions_m`: 5개 시점의 공 좌표. 예측할 수 없는 시점은 `null`, 공 출력을 지원하지 않으면 필드 전체를 `null`로 둡니다.

스키마는 `target_player_id`가 `pass` 경로에만 있는지, 실제 선수 ID인지 검사하지 않습니다. 생성하는 쪽에서 보장해야 합니다.

정량 평가는 **실제로 관측된 행동**에만 수행합니다. 선택되지 않은 행동에는 정답 궤적이 없으므로 정확도를 계산하거나 주장하지 않습니다. 모델 결과는 같은 분할에서 두 기준선과 함께 보고합니다.

## 5. 공개 데모와 승인 기준

- 공개 데모는 허용 목록(`data/demos/public_allowlist.json`, `PublicDemoAllowlist` 스키마)에 있는 ID만 제공합니다. `allow_unconfirmed_third_party_assets`는 기본값이 없는 필수 불리언입니다. 공개 환경에서는 `false`여야 하며, 이때 `nba_sportvu_demo` 데이터는 목록에 있어도 차단합니다.
- `excluded_training_sources`에는 `skillcorner_acb_raw`, `nba_sportvu_raw`, `teamtrack_raw`, `trackid3x3_raw`처럼 공개 데모에서 제외할 원본 데이터를 적습니다.
- 가상으로 구성한 데모는 `data_source: "fictional_curated_demo"`로 표시합니다.
- 공개 데모에는 실시간 추론이나 GPU가 필요하지 않습니다.
- **모델 재학습과 공개 배포는 각각 사전 승인이 필요합니다.** 승인 없이 실행하지 않습니다.

서버는 시작할 때 목록을 검사합니다. 목록이 잘못되었거나 `COURTLAB_DEMO_ALLOWLIST_PATH`로 지정한 파일이 없으면 데모를 하나도 제공하지 않습니다. 경로를 지정하지 않았고 데모 디렉터리에도 `public_allowlist.json`이 없으면 카탈로그 전체를 제공하므로, 공개 배포에는 이 파일을 반드시 포함합니다.

`scripts/build_pages.sh`와 루트 `Dockerfile`은 카탈로그에 허용되지 않은 ID나 NBA SportVU 데이터가 있으면 빌드를 중단합니다.
