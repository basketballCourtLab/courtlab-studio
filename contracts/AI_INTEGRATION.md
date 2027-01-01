# `courtlab-ai` ↔ `courtlab-studio` 연동 규약 (Prototype API v1)

본 문서는 `basketballCourtLab/courtlab-ai`의 공식 인계 문서(`FULLSTACK_HANDOFF.md`, `courtlab_openapi.json`)와 **WM-09**(커밋 `4f45d36`) 실험 결론을 기준으로 백엔드 분석 워커와 웹 프로토타입 간의 계약 경계를 정의합니다.

## 1. 계약 기준 파일
- [contracts/prototype_openapi.json](prototype_openapi.json) — OpenAPI 3.1.0 명세 (`CourtLab Prototype API v1.0.0`)
- [data/fixtures/demo_job_result.json](../data/fixtures/demo_job_result.json) — 정상 장면(`scene-01`) + 누락 검토 장면(`scene-02`) 합성 결과 픽스처

## 2. 워커 연동 모드 (`COURTLAB_WORKER_MODE`)
`backend/app/worker.py`의 `JobWorker`는 두 가지 실행 모드를 지원합니다.

| 모드 | 환경변수 | 동작 |
|---|---|---|
| `mock` *(기본값)* | `COURTLAB_WORKER_MODE=mock` | 업로드된 MP4를 `ffprobe`로 디코딩·길이(≤30초) 검증한 뒤 OpenAPI `Result` 규격의 합성 결과를 생성해 전체 업로드·동기화·메모 플로우를 즉시 시연 |
| `command` | `COURTLAB_WORKER_MODE=command`<br>`COURTLAB_WORKER_COMMAND="..."` | 외부 `courtlab-ai` 비전·추적 명령에 `{video}` / `{output}` 경로를 전달해 실행하고, 출력 JSON을 `app.schemas.Result`로 엄격 검증 후 저장 |

## 3. 상태 전이 및 표시 불변식
- 상태: `queued → processing → ready | review_required | failed`
- `ready`: 표시 가능한 장면이 1개 이상 (`review_required` 장면 포함 가능)
- `review_required`: 결과 JSON은 존재하나 표시 가능한 장면이 0개
- `failed`: `unprocessable_video`(디코딩 불가·30초 초과) 또는 `analysis_failed`, 결과 조회 시 `409 no_result`
- 시간 동기화: 원본 클립 0 기준 정수 밀리초(`t_ms`), 현재 시간 이하의 마지막 관측 프레임과 200 ms 초과 차이면 관측 없음 처리
- `metrics === null`이면 프론트엔드에서 임의 추정값을 계산하지 않고 공백(`–`)으로 표시
- `prediction` 기본값은 `null`이며 존재할 때도 사용자가 명시적으로 켠 경우에만 점선으로 구분 표시

## 4. WM-09 반영 기준 (`courtlab-ai@4f45d36`)
**결론: 서비스 기본값을 유지합니다.** 실험에서 개선된 항목은 있었지만 채택 기준을 충족하지 못했습니다.

| 항목 | 결과 | Studio 적용 |
|---|---|---|
| Transformer 오프라인 사후 연결 | SportsMOT A/B에서 IDF1 개선 | 선택 옵션, 기본 꺼짐 |
| 고해상도 타일 공 검출 | China 영상의 작은 공 검출에 도움, 지연 222–334 ms | 기본 경로에 미적용 |
| 10명 전원 2초 연속 관측 | 0/351건 | 누락 선수를 추정해 채우지 않고 `missing_players`로 검토 표시 |
| 경기 간 공 검출 채택 기준 | 미충족 | 업로드 영상의 공은 `unverified_hidden`으로 숨김 |

### 사후 연결 옵션 (`COURTLAB_WM09_POST_LINK`)
- 기본값은 `false`이며 `Settings.wm09_post_link`로 읽습니다.
- `COURTLAB_WORKER_MODE=command`의 외부 분석 명령을 위한 옵션입니다. Studio는 사후 연결을 직접 수행하지 않으며 `mock` 모드 결과에는 영향이 없습니다.
- 외부 명령은 서버 프로세스의 환경변수를 상속하므로 이 값을 직접 읽어 적용 여부를 결정합니다.
- `pipeline_meta.post_link_applied`에는 설정값이 아니라 **실제 적용 여부**를 기록합니다.

### 추가된 선택 필드
기존 결과 JSON은 아래 필드가 없어도 유효합니다.

- `Result.pipeline_meta`: `baseline_version`(필수, 업로드 기본값 `wm09-service-default`), `post_link_applied`, `ball_status`, `source_attribution`, `caveat`
- `Frame.ball_xy_m`: 코트 중심 원점의 `[x, y]` 미터 좌표 또는 `null`
- 공은 `ball_status`가 `verified`이고 `ball_xy_m`이 있을 때만 그립니다. `pipeline_meta`가 없으면 미검증으로 취급합니다.

스키마는 `ball_status`와 `ball_xy_m`의 조합을 검사하지 않습니다. 워커는 저장 전에 미검증 공 좌표를 예측 경로의 `ball_positions_m`까지 포함해 `null`로 바꿉니다.

## 5. 데이터 출처 분리

| | `user_video` | `fictional_curated_demo` |
|---|---|---|
| 경로 | `/api/jobs/**` | `/api/demos/**` |
| 접근 | 세션 인증, 소유자만 조회 | 비로그인 공개, `GET` 전용, `data/demos/public_allowlist.json`에 있는 데모만 |
| 좌표 | 업로드 영상 분석 결과 (`mock` 모드는 합성 좌표) | 직접 창작한 가상 장면 3개의 선수·공 좌표, 5 Hz(200 ms) |
| `ball_status` | `unverified_hidden` | `verified` |
| 영상 | 사용자가 올린 원본 MP4 | 기본 제공 영상 없음 |
| 메모 | DB에 저장 | 제공 메모는 읽기 전용, 체험 메모는 서버에 전송하지 않음 |

- 공개 데모 좌표는 가상 데이터이며 WM-09 비전 모델의 출력이 아니므로 데모 화면을 업로드 분석 성능의 근거로 제시하지 않습니다.
- NBA SportVU 데이터(`nba_sportvu_demo`)는 내부 전용이며 공개 번들에서 제외합니다. 데이터별 사용 범위와 What-if 모델 기준은 [DATASET_AND_WHATIF_STRATEGY.md](DATASET_AND_WHATIF_STRATEGY.md)를 따릅니다.
- 데모 데이터는 `COURTLAB_DEMO_DIR`(기본 `data/demos`)에서 읽습니다. `COURTLAB_DEMO_VIDEOS_DIR`을 지정하면 MP4 디렉터리만 바꿀 수 있습니다.
- 데모 MP4가 없으면 `has_video`는 `false`, `clip.playback_url`은 `null`이며 좌표와 지표는 그대로 제공합니다.
- 영상 응답은 HTTP Range를 지원합니다(`200`, `206`, `416`). 없는 데모는 `404 not_found`입니다.
