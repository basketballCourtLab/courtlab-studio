/** Quarter prototype: chunk lookup, stale data and resumable upload. */
// @ts-expect-error Node built-in; the app has no Node types.
import assert from "node:assert/strict";
// @ts-expect-error Node built-in; the app has no Node types.
import { test } from "node:test";
import type {
  QuarterChunkSummary,
  QuarterFrame,
  QuarterJob,
  QuarterUploadProgress,
} from "../../types/api";
import {
  chunkFrameAt,
  currentChunk,
  findChunkAt,
  isQuarterJobPolling,
  QUARTER_UPLOAD_PART_BYTES,
  sendQuarterFile,
  shouldPollManifest,
  trustedFrameMetrics,
  type CachedChunk,
} from "../quarter";

const summary = (index: number, patch: Partial<QuarterChunkSummary> = {}): QuarterChunkSummary => ({
  chunk_index: index,
  canonical_start_ms: index * 30_000,
  canonical_end_ms: (index + 1) * 30_000,
  context_start_ms: Math.max(0, index * 30_000 - 2000),
  context_end_ms: (index + 1) * 30_000 + 2000,
  state: "ready",
  processed_frames: 150,
  valid_10player_frames: 150,
  retry_count: 0,
  updated_at: "2026-01-01T00:00:00Z",
  ...patch,
});

const frameAt = (t_ms: number) => ({ t_ms, positions: [], metrics: null }) as unknown as QuarterFrame;

const cached = (index: number, times: number[]): CachedChunk => ({
  ...summary(index),
  quarter_job_id: "q1",
  players: [],
  frames: times.map(frameAt),
});

test("a boundary belongs to the next chunk, the end to the last", () => {
  const chunks = [summary(0), summary(1)];
  assert.equal(findChunkAt(chunks, 29_999)?.chunk_index, 0);
  assert.equal(findChunkAt(chunks, 30_000)?.chunk_index, 1);
  assert.equal(findChunkAt(chunks, 60_000)?.chunk_index, 1);
  assert.equal(findChunkAt(chunks, 60_001), null);
  assert.equal(findChunkAt([], 0), null);
});

test("no frame older than 200 ms is drawn", () => {
  const chunk = cached(0, [0, 200, 1000]);
  assert.equal(chunkFrameAt(chunk, 400)?.t_ms, 200);
  assert.equal(chunkFrameAt(chunk, 401), null);
  assert.equal(chunkFrameAt(chunk, 999), null);
  assert.equal(chunkFrameAt(chunk, 1000)?.t_ms, 1000);
  assert.equal(chunkFrameAt(null, 0), null);
});

test("metrics need a ready chunk and ten distinct observed players", () => {
  const ids = Array.from({ length: 10 }, (_, i) => `p${i}`);
  const metrics = {
    attack_width_m: 1,
    defense_width_m: 1,
    attack_mean_nearest_defender_m: 1,
  };
  const good: QuarterFrame = {
    t_ms: 0,
    chunk_index: 0,
    review_state: "ready",
    issues: [],
    positions: ids.map((player_id, i) => ({ player_id, xy_m: [i, i % 5] })),
    metrics,
    observation_status: "observed",
  };
  const chunk: CachedChunk = {
    ...cached(0, []),
    players: ids.map((id, i) => ({ id, label: id, role: i < 5 ? "attack" : "defense" })),
  };
  const check = (patch: Partial<QuarterFrame>, state: CachedChunk["state"] = "ready") =>
    trustedFrameMetrics({ ...chunk, state }, { ...good, ...patch });
  const [first, ...rest] = good.positions;

  assert.deepEqual(check({}), metrics);
  assert.equal(check({}, "review_required"), null);
  assert.equal(check({ review_state: "review_required" }), null);
  assert.equal(check({ metrics: null }), null);
  assert.equal(check({ observation_status: "missing" }), null);
  assert.equal(check({ observation_status: "estimated" }), null);
  assert.equal(check({ issues: ["missing_players"] }), null);
  assert.equal(check({ positions: [{ ...first, xy_m: null }, ...rest] }), null);
  assert.equal(check({ positions: rest }), null);
  assert.equal(check({ positions: [{ ...first, player_id: "p1" }, ...rest] }), null);
  assert.equal(trustedFrameMetrics(chunk, null), null);
  assert.equal(trustedFrameMetrics(null, good), null);
});

test("a loaded chunk is dropped once the manifest moves on", () => {
  const cache = new Map([[0, cached(0, [0])]]);
  assert.ok(currentChunk(cache, summary(0)));
  assert.equal(currentChunk(cache, summary(0, { updated_at: "2026-01-01T00:00:05Z" })), null);
  assert.equal(currentChunk(cache, summary(0, { state: "processing" })), null);
  assert.equal(currentChunk(cache, summary(1)), null);
});

test("polling needs an active job with unfinished chunks", () => {
  const poll = (state: QuarterJob["state"], chunks: QuarterChunkSummary[]) =>
    shouldPollManifest({ job: { state } as QuarterJob, chunks });
  assert.equal(poll("partial_ready", [summary(0), summary(1, { state: "queued" })]), true);
  assert.equal(poll("partial_ready", [summary(0), summary(1, { state: "failed" })]), false);
  assert.equal(poll("queued", []), true);
  assert.equal(poll("uploading", []), false);
  assert.equal(poll("ready", [summary(0)]), false);
});

test("the job list stops polling once every chunk has settled", () => {
  const poll = (state: QuarterJob["state"], completed_chunks = 0, failed_chunks = 0) =>
    isQuarterJobPolling({ state, completed_chunks, failed_chunks, chunk_count: 4 } as QuarterJob);
  assert.equal(poll("partial_ready", 2, 1), true);
  assert.equal(poll("partial_ready", 3, 1), false);
  assert.equal(poll("queued"), true);
  assert.equal(poll("processing"), true);
  for (const state of ["uploading", "ready", "review_required", "failed"] as const) {
    assert.equal(poll(state), false, state);
  }
});

test("an interrupted upload goes on from the server's offset", async () => {
  const file = new Blob([new Uint8Array(QUARTER_UPLOAD_PART_BYTES * 2 + 10)]);
  const sent: [number, number][] = [];
  let stop = false;
  const upload = async (offset: number, part: Blob) => {
    sent.push([offset, part.size]);
    return { uploaded_bytes: offset + part.size } as QuarterUploadProgress;
  };
  const send = (offset: number) =>
    sendQuarterFile({
      file,
      offset,
      upload,
      onProgress: (bytes) => {
        if (bytes === QUARTER_UPLOAD_PART_BYTES && offset === 0) stop = true;
      },
      shouldStop: () => stop,
    });

  assert.equal(await send(0), false);
  assert.deepEqual(sent, [[0, QUARTER_UPLOAD_PART_BYTES]]);

  // The server may hold part of a piece whose answer was lost.
  stop = false;
  assert.equal(await send(QUARTER_UPLOAD_PART_BYTES + 7), true);
  assert.deepEqual(sent.slice(1), [
    [QUARTER_UPLOAD_PART_BYTES + 7, QUARTER_UPLOAD_PART_BYTES],
    [QUARTER_UPLOAD_PART_BYTES * 2 + 7, 3],
  ]);
  assert.equal(await send(file.size), true);
  assert.equal(sent.length, 3);
});

test("an upload that does not advance fails instead of looping", async () => {
  await assert.rejects(
    sendQuarterFile({
      file: new Blob(["abc"]),
      offset: 0,
      upload: async () => ({ uploaded_bytes: 0 }) as QuarterUploadProgress,
      onProgress: () => {},
      shouldStop: () => false,
    })
  );
});
