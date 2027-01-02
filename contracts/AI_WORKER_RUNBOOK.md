# AI 워커 연결 런북

AI 엔지니어가 실제 `courtlab-ai` 워커를 Studio에 연결하고 쿼터 프로토타입을 시험하는 절차입니다. 계약의 의미는 [AI_INTEGRATION.md](AI_INTEGRATION.md), 필드 형식은 [prototype_openapi.json](prototype_openapi.json)을 기준으로 합니다.

**현재 상태:** v1 클립은 명령만 지정하면 연결할 수 있습니다. v2 쿼터는 합성 좌표만 생성하며 실제 워커를 붙이려면 코드 작업이 필요합니다.

명령은 모두 저장소 루트에서 실행합니다.

## 1. 실제 v1 클립 워커 연결

### 환경변수

| 변수 | 값 | 설명 |
|---|---|---|
| `COURTLAB_WORKER_MODE` | `command` | 기본값은 `mock`. 오타 등 `command`가 아닌 값은 모두 `mock`으로 처리되므로 시작 후 `/api/capabilities`로 확인 |
| `COURTLAB_WORKER_COMMAND` | 명령 템플릿 | 비어 있으면 작업이 `analysis_failed`로 실패. mock으로 대체하지 않음 |
| `COURTLAB_WM09_POST_LINK` | `false`(기본) / `true` | 사후 연결 요청. 명령에는 `1` 또는 `0`으로 전달 |
| `COURTLAB_WM18_TACTICS_ENABLED` | `false`(기본) / `true` | 전술 후보 허용. CLI 인자는 없으며 명령이 환경변수를 직접 읽음 |

`docker-compose.yml`은 이 중 `COURTLAB_WORKER_MODE`만 전달합니다. Compose로 실행하려면 나머지 변수를 추가하고, 컨테이너 안에서 워커 명령을 실행할 수 있어야 합니다.

### CLI 인자

```bash
export COURTLAB_WORKER_MODE=command
export COURTLAB_WORKER_COMMAND='/opt/courtlab-ai/bin/analyze --video {video} --output {output} {post_link}'
```

위 경로는 예시입니다.

| 자리표시자 | 치환 값 |
|---|---|
| `{video}` | 업로드된 MP4의 경로. 파일명은 `{job_id}.mp4` |
| `{output}` | 결과 JSON을 쓸 임시 경로 |
| `{post_link}` | 켜져 있으면 `--post-link`, 꺼져 있으면 인자 제거 |

- `{video}`와 `{output}`이 모두 없으면 `--video <경로> --output <경로>`가 뒤에 붙습니다. 하나만 쓰면 나머지는 전달되지 않으므로 둘 다 쓰거나 둘 다 생략합니다.
- `{post_link}`가 없고 옵션이 켜져 있으면 `--post-link`가 뒤에 붙습니다.
- 셸을 거치지 않으므로 파이프, 리다이렉션, `$VAR`는 동작하지 않습니다. 필요하면 래퍼 스크립트를 사용합니다.
- 제한 시간은 **300초**이며 코드에 고정되어 있습니다. 작업은 프로세스당 최대 2개가 동시에 실행되므로 GPU 메모리를 그에 맞게 확보합니다.
- 종료 코드 `0`과 출력 파일이 모두 있어야 성공입니다. 실패 원인은 서버 로그에만 남고 사용자에게는 일반 오류 문구가 표시됩니다.

### 출력 JSON

`backend/app/schemas.py`의 `Result`를 따릅니다. 예시는 [demo_job_result.json](../data/fixtures/demo_job_result.json)입니다.

- `schema_version: 1`, `data_source: "user_video"`, `sampling.interval_ms: 200`. `job_id`는 영상 파일명에서 확장자를 뺀 값을 사용합니다.
- `players`는 0명 또는 10명입니다. 지표를 내려면 공격 5명, 수비 5명이어야 합니다.
- 프레임마다 `positions` 10개가 필요합니다. 관측하지 못한 선수는 추정하지 말고 `xy_m: null`로 둡니다.
- 좌표는 코트 중심 원점의 미터 단위이며 `x`는 ±14, `y`는 ±7.5 이내입니다.
- `t_ms`는 클립 기준 200 ms 배수이며 클립 길이 이내입니다. 장면당 최대 150프레임입니다.
- 서버는 지표를 대신 계산하지 않습니다. 유효 프레임에는 워커가 `metrics`를 채웁니다. 같은 공식을 쓰려면 `backend/app/tactics_geometry.py`의 `compute_extended_frame_metrics`를 참고합니다.
- `observation_status`, `calibration_status`, `post_link_applied`에는 실제 상태를 기록합니다. `ball_status: "verified"`는 공 검증 기준을 통과한 경우에만 사용합니다.

**정의되지 않은 필드, 코트 밖 좌표, 범위를 벗어난 값이 하나라도 있으면 결과 전체가 거부되고 작업이 실패합니다.**

### 서버 정제 규칙

스키마 검증을 통과한 결과에는 `sanitize_result`가 저장할 때와 조회할 때 모두 적용됩니다.

| 대상 | 규칙 |
|---|---|
| 공 | `ball_status`가 `verified`가 아니면 `ball_xy_m`과 `ball_positions_m`을 `null`로 변경 |
| 지표 | `is_valid_10player_frame`을 통과하지 못한 프레임의 `metrics`를 `null`로 변경 |
| WM-18 | 옵션이 꺼져 있으면 모두 제거. 켜져 있으면 유효 프레임 13개의 중심에 있고 구간이 `t_ms ± 1200`인 이벤트만 유지 |
| WM-18 상태 | `consecutive_valid_frames`는 다시 계산하고 `review_status`는 `candidate`로 초기화 |

커버리지는 저장할 때 서버가 다시 계산하며 `pipeline_meta`에 있던 값도 교체합니다.

서버는 `verified`, `observed` 같은 상태나 지표 값이 사실인지는 확인할 수 없습니다. 정확하게 기록할 책임은 워커에 있습니다.

### 스모크 테스트

먼저 워커를 직접 실행하고 출력을 검사합니다. 30초 이하의 H.264 MP4를 사용합니다.

```bash
CLIP=/path/to/clip.mp4
OUT=$(mktemp -d)/result.json
/opt/courtlab-ai/bin/analyze --video "$CLIP" --output "$OUT"

PYTHONPATH=backend backend/.venv/bin/python - "$OUT" <<'PY'
import sys
from pathlib import Path

from app.config import Settings
from app.schemas import Result
from app.worker import sanitize_result

result = Result.model_validate_json(Path(sys.argv[1]).read_text(encoding="utf-8"))


def counts():
    frames = [frame for scene in result.scenes for frame in scene.frames]
    return {
        "frames": len(frames),
        "with_metrics": sum(frame.metrics is not None for frame in frames),
        "with_ball": sum(frame.ball_xy_m is not None for frame in frames),
        "events": sum(len(scene.tactical_events or []) for scene in result.scenes),
    }


print("worker output:", counts())
sanitize_result(result, Settings.from_env())
print("after server rules:", counts())
PY
```

두 줄의 수치가 다르면 서버가 일부 값을 제거한 것이므로 워커 출력을 확인합니다.

다음으로 임시 DB와 저장소로 서버를 실행합니다. 앞에서 설정한 워커 환경변수가 있는 셸을 사용합니다.

```bash
SMOKE=$(mktemp -d)
COURTLAB_DB_PATH="$SMOKE/smoke.db" COURTLAB_STORAGE_DIR="$SMOKE/storage" \
  PYTHONPATH=backend backend/.venv/bin/python -m uvicorn app.main:app --port 8010
```

다른 셸에서 업로드합니다. 계정은 로컬 시드 데모 계정입니다.

```bash
API=http://127.0.0.1:8010/api
CLIP=/path/to/clip.mp4
JAR=$(mktemp)

curl -s "$API/capabilities"   # worker_mode가 command인지 확인
curl -s -c "$JAR" -H 'Content-Type: application/json' \
  -d '{"email":"coach@courtlab.local","password":"courtlab-demo"}' "$API/auth/login"
JOB=$(curl -s -b "$JAR" -F "video=@$CLIP;type=video/mp4" "$API/jobs" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')

curl -s -b "$JAR" "$API/jobs/$JOB"          # ready 또는 review_required가 될 때까지 반복
curl -s -b "$JAR" "$API/jobs/$JOB/result"
```

`worker_mode: "command"`, `is_synthetic: false`이고 상태가 `ready` 또는 `review_required`이면 연결된 것입니다. `is_synthetic: false`는 mock 모드가 아니었다는 뜻이며 정확도를 보증하지 않습니다.

## 2. v2 쿼터 프로토타입 활성화와 시험

### 환경변수

| 변수 | 기본값 | 설명 |
|---|---|---|
| `COURTLAB_QUARTER_MODE_ENABLED` | `false` | `true`로 설정하면 API와 화면이 열림 |
| `COURTLAB_QUARTER_REAL_INFERENCE_ENABLED` | `false` | 예약된 설정. `true`로 바꿔도 현재는 효과 없음 |
| `COURTLAB_QUARTER_MAX_CONCURRENCY` | `2` | 동시에 처리하는 청크 수 |
| `COURTLAB_QUARTER_CHUNK_DURATION_MS` | `30000` | 겹침을 포함한 청크 최대 길이. 5,000~30,000 |
| `COURTLAB_QUARTER_OVERLAP_MS` | `2000` | 인접한 두 청크가 공유하는 겹침의 총길이. 경계 양쪽에 절반씩 나눔. 0~2,000 |
| `COURTLAB_QUARTER_MAX_UPLOAD_BYTES` | `2000000000` | 최대 파일 크기. 스키마 상한도 2 GB |
| `COURTLAB_QUARTER_MAX_DURATION_MS` | `1800000` | 최대 영상 길이. 스키마 상한도 30분 |

기본 설정에서 청크는 28초씩 진행합니다. 경계 양쪽에 1초씩 문맥을 더하므로 인접한 청크는 총 2초 겹치고, 문맥을 포함한 청크 길이는 최대 30초입니다. 겹친 프레임은 한 번만 저장합니다.

### 벤치마크 실행

```bash
PYTHONPATH=backend backend/.venv/bin/python scripts/benchmark_quarter.py \
  --json-out /tmp/quarter_benchmark.json
```

스크립트는 임시 DB와 고정 설정(30초 청크, 2초 겹침, 동시 처리 2개)을 사용합니다. 위 환경변수는 결과에 영향을 주지 않습니다.

### mock CPU 프로토타입 기준값

> **`gpu_inference_measured: false` — 실제 GPU 분석 속도가 아닙니다.** 영상은 1 KB 자리표시자이고 길이도 지정한 값입니다. 디코딩과 캘리브레이션은 실행하지 않아 0 ms이며, 추론 시간은 CPU에서 합성 프레임을 만드는 시간입니다.

| 영상 길이 | 청크 | 프레임 | 제거된 겹침 프레임 | 전체 시간 |
|---:|---:|---:|---:|---:|
| 1분 | 3 | 300 | 20 | 25 ms |
| 5분 | 11 | 1,500 | 100 | 116 ms |
| 20분 | 43 | 6,000 | 420 | 449 ms |
| 30분 | 65 | 9,000 | 640 | 679 ms |

측정: 2027-01-02, macOS arm64, Python 3.13.14. 이 표는 청크 계획, 합성 프레임 생성, 중복 제거, JSON 저장, SQLite 처리 비용만 보여 줍니다. 실제 처리 시간을 추정하는 데 사용하지 않습니다.

## 3. 누락된 의존성과 현재 한계

- **실제 GPU 워커가 없습니다.** YOLO11s, BoT-SORT, 카메라 캘리브레이션, WM-17/18/19 가중치를 포함한 `courtlab-ai` 워커가 이 환경에 연결되어 있지 않습니다. `quarter_real_inference_enabled`는 `false`로 유지됩니다.
- **쿼터 청크는 재시작할 때 복구되지만 v1 작업은 복구되지 않습니다.** 쿼터 기능이 켜져 있으면 서버가 시작할 때 `processing` 청크를 `queued`로 되돌리고, 업로드가 끝난 작업의 `queued` 청크를 모두 다시 대기열에 넣습니다. `ready`, `review_required`, `failed` 청크는 건드리지 않습니다. 중단된 청크는 처음부터 다시 분석합니다. 대기 중이거나 처리 중이던 v1 작업은 여전히 멈춘 채로 남습니다.
- **DB 하나에 API 프로세스 하나만 실행해야 합니다.** 시작 시 복구는 다른 프로세스가 처리 중인 청크를 구분하지 못하므로, 여러 프로세스가 DB를 공유하면 같은 청크를 중복 처리할 수 있습니다.
- **페이지를 새로고침하면 브라우저의 업로드 상태가 사라집니다.** 서버에는 받은 바이트와 위치가 남지만 화면에서 같은 작업을 이어 올릴 수 없습니다.

### v2에 실제 워커를 붙일 때 바꿀 코드

| 위치 | 현재 동작 | 필요한 작업 |
|---|---|---|
| `backend/app/quarter_worker.py`의 `_analyze_chunk` | 합성 프레임 생성 | 청크의 문맥 구간을 디코딩하고 추론. `t_ms`는 원본 영상 기준으로 기록 |
| 같은 함수의 유효 프레임 집계 | `review_state`와 `metrics`만 확인 | `is_valid_10player_frame`으로 교체 |
| `backend/app/worker.py`의 `sanitize_quarter_chunk` | 조회할 때 v1과 같은 WM-18 13프레임 검사 적용. `ready` 청크의 이벤트만 유지 | 저장하기 전에도 호출. 이벤트의 `scene_id`는 `chunk-0000` 형식(네 자리 청크 번호)으로 기록 |
| `backend/app/routes/quarter_jobs.py`의 `create_quarter_job` | 합성 작업으로 고정 | 실제 실행 결과에 따라 표시와 파이프라인 버전 기록 |
| `backend/app/main.py`의 `capabilities` | 실제 추론을 `false`로 고정 | 워커가 실제로 연결된 경우에만 `true` 반환 |

## 4. 운영 활성화 전 승인 기준

아래 항목을 **모두** 충족하기 전에는 운영 환경에서 쿼터 기능을 켜지 않습니다.

- [ ] **실제 성능:** 1, 5, 20, 30분 길이의 실제 H.264 영상을 고정된 대상 GPU에서 측정합니다. 업로드, 대기, 디코딩, 추론, 캘리브레이션, 검토, 게시 시간의 p50과 p95를 각각 기록합니다. 목표는 24분 영상의 첫 결과까지 걸리는 시간이 중앙값 기준 5분 이하입니다.
- [ ] **정확도:** 캘리브레이션 정확도, 유효 10인 커버리지, WM-18의 추천 보류(abstention) 정밀도를 독립된 홀드아웃 경기에서 검증합니다. 같은 경기를 나눈 분할은 인정하지 않습니다.
- [ ] **운영 안정성:** 실제 워커를 연결한 상태의 시작 시 청크 복구, 저장소 보존 기간과 정리, 동시 처리 제한을 부하 상태에서 확인합니다.
- [ ] **자동 검사:** 아래 명령이 모두 통과합니다.

```bash
backend/.venv/bin/python -m pytest backend/tests -v
(cd frontend && npx tsc --noEmit && npm test && npm run build)
bash scripts/build_pages.sh
```

현재 `timings`는 청크별 시간을 합산한 값이라 p50과 p95, 첫 결과까지의 시간을 제공하지 않습니다. 첫 번째 기준을 측정하려면 별도 계측이 필요합니다.
