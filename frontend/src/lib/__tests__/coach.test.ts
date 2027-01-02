/** Coach workspace: addresses, error copy and both API clients. */
// @ts-expect-error Node built-in; the app has no Node types.
import assert from "node:assert/strict";
// @ts-expect-error Node built-in; the app has no Node types.
import { beforeEach, test } from "node:test";
import { staticApi } from "../../api/staticClient";
import type { Result, RosterAssignment, SceneReviewInput } from "../../types/api";
import { buildCoachWorkspaceUrl, buildQuarterUrl, parseRoute } from "../router";
import { errorText, serverText } from "../serverCopy";

// Vite supplies this; the clients read it when they load or build an address.
(import.meta as unknown as { env: Record<string, string> }).env ??= { BASE_URL: "/" };

const open = (path: string) => {
  const { pathname, search } = new URL(path, "https://example.test");
  return parseRoute({ pathname, search } as Location);
};

const clip = (name = "clip.mp4") => new File(["video"], name, { type: "video/mp4" });

const hasCode = (status: number, code: string) => (error: { status: number; code: string }) =>
  error.status === status && error.code === code;

test("only the workspace's own addresses are explicit", () => {
  assert.deepEqual(open(buildCoachWorkspaceUrl()), { name: "jobs", explicit: true });
  assert.deepEqual(open("/coach/"), { name: "jobs", explicit: true });
  assert.deepEqual(open("/"), { name: "jobs" });
});

test("quarter addresses survive a round trip", () => {
  assert.equal(buildQuarterUrl("quarter-1", 1200), "/quarter/quarter-1?t=1200");
  assert.deepEqual(open(buildQuarterUrl("quarter-1", 1200)), {
    name: "quarter-detail",
    quarterJobId: "quarter-1",
    tMs: 1200,
  });
  assert.deepEqual(open(buildQuarterUrl("a b/c")), {
    name: "quarter-detail",
    quarterJobId: "a b/c",
    tMs: null,
  });
});

test("new error codes are translated, with the server's text in Korean", () => {
  for (const code of ["feature_disabled", "invalid_state"]) {
    assert.equal(errorText(code, "원문", "ko"), "원문");
    for (const locale of ["en", "es", "ja", "zh"] as const) {
      assert.notEqual(errorText(code, "원문", locale), "원문");
    }
  }
});

// --- Static client ---------------------------------------------------------------------------

beforeEach(async () => {
  await staticApi.login({ email: "coach@courtlab.local", password: "courtlab-demo" });
});

test("static: a created job carries its labels and is marked synthetic", async () => {
  const progress: number[] = [];
  const job = await staticApi.createJob(clip(), {
    title: " 1쿼터 수비 ",
    gameLabel: "결승",
    teamLabel: " ",
    quarterLabel: "1Q",
    onProgress: (pct) => progress.push(pct),
  });
  assert.equal(job.title, "1쿼터 수비");
  assert.equal(job.game_label, "결승");
  assert.equal(job.team_label, null);
  assert.equal(job.quarter_label, "1Q");
  assert.equal(job.duration_ms, 8000);
  assert.equal(job.analysis_coverage_pct, 100);
  assert.equal(job.valid_10player_coverage_pct, 50);
  assert.equal(job.review_status, "unreviewed");
  assert.equal(job.worker_mode, "mock");
  assert.equal(job.is_synthetic, true);
  assert.equal(job.job_kind, "clip");
  assert.deepEqual(progress, [100]);

  assert.equal((await staticApi.createJob(clip(), "제목")).title, "제목");
  assert.equal((await staticApi.createJob(clip("fast break.mp4"))).title, "fast break");
});

test("static: only a failed job can be retried", async () => {
  const job = await staticApi.createJob(clip());
  await assert.rejects(staticApi.retryJob(job.id), hasCode(409, "invalid_state"));
  await assert.rejects(staticApi.retryJob("job-none"), hasCode(404, "not_found"));
});

test("static: reviews are revisioned and never change the result", async () => {
  const { id } = await staticApi.createJob(clip());
  const before = structuredClone(await staticApi.getJobResult(id));
  const review = (
    scene_id: string,
    roster_decision: SceneReviewInput["roster_decision"] = "confirmed"
  ) => staticApi.createReview(id, { scene_id, calibration_decision: "confirmed", roster_decision });
  const status = async () => (await staticApi.getJob(id)).review_status;

  assert.equal((await review("scene-01", "unavailable")).revision, 1);
  assert.equal(await status(), "in_review");
  assert.equal((await review("scene-02")).revision, 1);
  assert.equal(await status(), "in_review");
  assert.equal((await review("scene-01")).revision, 2);
  assert.equal(await status(), "confirmed");
  await review("scene-02", "rejected");
  assert.equal(await status(), "rejected");

  const reviews = await staticApi.listReviews(id);
  assert.deepEqual(
    reviews.map((r) => [r.scene_id, r.revision]),
    [
      ["scene-01", 1],
      ["scene-01", 2],
      ["scene-02", 1],
      ["scene-02", 2],
    ]
  );
  assert.deepEqual(await staticApi.getJobResult(id), before);
  await assert.rejects(review("scene-99"), hasCode(400, "invalid_request"));

  await staticApi.login({ email: "coach-b@courtlab.local", password: "courtlab-demo" });
  await assert.rejects(staticApi.listReviews(id), hasCode(404, "not_found"));
});

test("static: quarter mode is off", async () => {
  assert.equal((await staticApi.capabilities()).quarter_mode_enabled, false);
  await assert.rejects(staticApi.listQuarterJobs(), hasCode(403, "feature_disabled"));
  assert.throws(() => staticApi.quarterVideoUrl(), hasCode(403, "feature_disabled"));
});

test("static: quarter methods check the sign-in before the feature", async () => {
  const methods = [
    staticApi.listQuarterJobs,
    staticApi.createQuarterJob,
    staticApi.getQuarterManifest,
    staticApi.getQuarterUploadProgress,
    staticApi.uploadQuarterChunk,
    staticApi.getQuarterChunks,
    staticApi.retryQuarterChunk,
  ];
  for (const call of methods) await assert.rejects(call(), hasCode(403, "feature_disabled"));
  await staticApi.logout();
  for (const call of methods) await assert.rejects(call(), hasCode(401, "unauthenticated"));
});

test("static: a stored result is sanitized on the way out, and reviews are checked", async () => {
  const made = await staticApi.getJobResult((await staticApi.createJob(clip())).id);
  const [ready, occluded] = made.scenes;
  const { metrics } = ready.frames[0];
  assert.ok(metrics, "valid frames keep their metrics");
  const event = {
    id: "e1",
    event_type: "drive",
    scene_id: "scene-01",
    t_ms: 0,
    window_start_ms: 0,
    window_end_ms: 400,
    source: "wm18_candidate",
    model_version: "wm18",
    consecutive_valid_frames: 13,
  } as const;
  const stored: Result = {
    ...made,
    scenes: [
      {
        ...ready,
        tactical_events: [event],
        original_candidates: [{ candidate_id: "c1" }],
        scene_players: [], // Falls back to the clip's roster.
        frames: ready.frames.map((f) => ({ ...f, ball_xy_m: [1, 1] })),
      },
      { ...occluded, frames: occluded.frames.map((f) => ({ ...f, metrics })) },
      {
        ...ready,
        id: "scene-03",
        calibration_status: "uncalibrated",
        original_candidates: [{ candidate_id: "c1" }],
        // p10 is on the clip's roster but not in this scene, and p11 is the reverse.
        scene_players: [
          ...made.players.filter((p) => p.id !== "p10"),
          { ...made.players[9], id: "p11" },
        ],
      },
    ],
  };

  // The seeded job's result is fetched, so a test can supply it.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify(stored))) as typeof fetch;
  let shown: Result;
  try {
    shown = await staticApi.getJobResult("demo-job-01");
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.ok(shown.scenes.every((s) => s.frames.every((f) => f.ball_xy_m === null)));
  assert.ok(shown.scenes.every((s) => !s.tactical_events));
  assert.deepEqual(shown.scenes[0].frames[0].metrics, metrics);
  for (const scene of shown.scenes.slice(1)) {
    assert.ok(scene.frames.every((f) => f.metrics === null), scene.id);
  }

  const review = (over: Partial<SceneReviewInput>) =>
    staticApi.createReview("demo-job-01", {
      scene_id: "scene-01",
      calibration_decision: "unavailable",
      roster_decision: "unavailable",
      ...over,
    });
  const assign = (over: Partial<RosterAssignment> = {}): Partial<SceneReviewInput> => ({
    roster_decision: "confirmed",
    roster_assignments: [
      { player_id: "p01", scene_slot: "A1", team: "A", role: "attack", candidate_id: "c1", ...over },
    ],
  });
  const decision = { event_id: "e1", decision: "confirmed" } as const;
  const rejected: Partial<SceneReviewInput>[] = [
    // e1 is stored but never shown, so it cannot be decided on.
    { tactical_event_decisions: [decision] },
    assign({ player_id: "p11" }),
    { scene_id: "scene-03", ...assign({ player_id: "p10" }) },
    assign({ team: "B" }),
    assign({ candidate_id: "c9" }),
    { roster_decision: "confirmed" },
  ];
  for (const input of rejected) {
    await assert.rejects(review(input), hasCode(400, "invalid_request"));
  }
  assert.equal((await review(assign())).revision, 1);
  assert.equal((await review(assign({ player_id: "p10" }))).revision, 2);
  const own = { scene_id: "scene-03", ...assign({ player_id: "p11" }) };
  assert.equal((await review(own)).revision, 1);
});

// --- HTTP client -----------------------------------------------------------------------------

test("http: XHR upload reports progress and turns an error body into ApiClientError", async () => {
  const { api } = await import("../../api/client");
  const sent: FakeXhr[] = [];
  let reply = { status: 202, responseText: '{"id":"job-1"}' };
  class FakeXhr {
    upload: { onprogress?: (e: object) => void } = {};
    withCredentials = false;
    status = 0;
    responseText = "";
    url = "";
    form: FormData | null = null;
    onload?: () => void;
    onerror?: () => void;
    open(_method: string, url: string) {
      this.url = url;
    }
    send(form: FormData) {
      this.form = form;
      sent.push(this);
      this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 });
      Object.assign(this, reply);
      if (reply.status === 0) this.onerror?.();
      else this.onload?.();
    }
  }
  const g = globalThis as unknown as { XMLHttpRequest?: unknown };
  g.XMLHttpRequest = FakeXhr;
  try {
    const progress: number[] = [];
    const options = { gameLabel: " 결승 ", onProgress: (pct: number) => progress.push(pct) };
    assert.equal((await api.createJob(clip(), options)).id, "job-1");
    assert.deepEqual(progress, [25, 100]);
    assert.equal(sent[0].url, "/api/jobs");
    assert.equal(sent[0].withCredentials, true);
    assert.equal(sent[0].form?.get("game_label"), "결승");
    assert.equal(sent[0].form?.has("title"), false);

    reply = { status: 413, responseText: '{"error":{"code":"file_too_large","message":"큼"}}' };
    await assert.rejects(api.createJob(clip(), options), hasCode(413, "file_too_large"));
    reply = { status: 502, responseText: "<html>" };
    await assert.rejects(api.createJob(clip(), options), hasCode(502, "http_502"));
    reply = { status: 0, responseText: "" };
    await assert.rejects(api.createJob(clip(), options), TypeError);
  } finally {
    delete g.XMLHttpRequest;
  }
});

test("http: quarter upload and chunk requests", async () => {
  const { api } = await import("../../api/client");
  const realFetch = globalThis.fetch;
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response("{}");
  }) as typeof fetch;
  try {
    await api.uploadQuarterChunk("q 1", 8, new Blob(["x"]));
    await api.getQuarterChunks("q1", { limit: 2, tMs: 0 });
    await api.createJob(clip(), "제목");
  } finally {
    globalThis.fetch = realFetch;
  }
  const headers = new Headers(calls[0].init.headers);
  assert.equal(calls[0].url, "/api/v2/quarter-jobs/q%201/upload");
  assert.equal(calls[0].init.method, "PUT");
  assert.equal(headers.get("Upload-Offset"), "8");
  assert.equal(headers.get("Content-Type"), "application/octet-stream");
  assert.equal(calls[1].url, "/api/v2/quarter-jobs/q1/chunks?limit=2&t_ms=0");
  assert.equal((calls[2].init.body as FormData).get("title"), "제목");
  assert.equal(api.quarterVideoUrl("q1"), "/api/v2/quarter-jobs/q1/video");
});

test("worker caveats and errors are translated", () => {
  const caveats = [
    "업로드 영상을 추론한 결과가 아닌 합성(mock) 좌표입니다. WM-09 평가 기준에 따라 서비스 기본값을 유지합니다. 가림 구간은 검토 필요로 표시되며 미검증 공 위치는 숨깁니다.",
    "합성(mock) 좌표로 만든 예시 후보이며 모델이 탐지한 결과가 아닙니다. 코치 검토가 필요합니다.",
  ];
  const errors = [
    "외부 AI 워커 명령(COURTLAB_WORKER_COMMAND)이 설정되지 않았습니다.",
    "모든 구간의 분석에 실패했습니다.",
    "구간 분석 중 오류가 발생했습니다.",
  ];
  for (const locale of ["en", "es", "ja", "zh"] as const) {
    for (const raw of caveats) assert.notEqual(serverText(raw, locale), raw);
    for (const raw of errors) {
      assert.notEqual(errorText("unknown_code", raw, locale), raw);
    }
    const tooLong = "최대 30분 길이의 쿼터 영상만 분석할 수 있습니다.";
    assert.match(errorText("unprocessable_video", tooLong, locale), /30/);
  }
});
