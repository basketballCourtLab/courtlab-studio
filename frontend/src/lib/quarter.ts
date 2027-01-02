import type {
  ChunkState,
  FrameMetrics,
  QuarterChunkResult,
  QuarterChunkSummary,
  QuarterFrame,
  QuarterJob,
  QuarterJobManifest,
  QuarterJobState,
  QuarterUploadProgress,
} from "../types/api";
import { computeObservedTeamMetrics } from "./coachMetrics";
import { resolveFrameAtTime } from "./sync";

export const QUARTER_POLL_MS = 2500;
export const QUARTER_UPLOAD_PART_BYTES = 2 * 1024 * 1024;

/** A loaded chunk, stamped with the manifest's `updated_at` so a retried one is loaded again. */
export type CachedChunk = QuarterChunkResult & { updated_at: string };

const ACTIVE_JOB_STATES: QuarterJobState[] = ["queued", "processing", "partial_ready"];

export const isQuarterJobActive = (state: QuarterJobState): boolean =>
  ACTIVE_JOB_STATES.includes(state);

/** A partly ready job is done once every chunk has settled, even if some failed. */
export const isQuarterJobPolling = (job: QuarterJob): boolean =>
  job.state === "queued" ||
  job.state === "processing" ||
  (job.state === "partial_ready" && job.completed_chunks + job.failed_chunks < job.chunk_count);

export const isChunkPending = (state: ChunkState): boolean =>
  state === "queued" || state === "processing";

/** Only these chunks have coordinates to load. */
export const isChunkCompleted = (state: ChunkState): boolean =>
  state === "ready" || state === "review_required";

export function shouldPollManifest({ job, chunks }: QuarterJobManifest): boolean {
  // Chunks are planned just after the upload ends, so an active job may have none yet.
  return (
    isQuarterJobActive(job.state) &&
    (chunks.length === 0 || chunks.some((chunk) => isChunkPending(chunk.state)))
  );
}

/** Canonical ranges are half-open; the end of the video belongs to the last chunk. */
export function findChunkAt(
  chunks: QuarterChunkSummary[],
  tMs: number
): QuarterChunkSummary | null {
  const found = chunks.find((c) => c.canonical_start_ms <= tMs && tMs < c.canonical_end_ms);
  if (found) return found;
  const last = chunks[chunks.length - 1];
  return last && tMs === last.canonical_end_ms ? last : null;
}

/** The loaded chunk, unless the manifest has moved on since. */
export function currentChunk(
  cache: ReadonlyMap<number, CachedChunk>,
  summary: QuarterChunkSummary | null
): CachedChunk | null {
  if (!summary || !isChunkCompleted(summary.state)) return null;
  const cached = cache.get(summary.chunk_index);
  return cached && cached.updated_at === summary.updated_at ? cached : null;
}

/** The frame to draw, or null when the latest one is over 200 ms old. */
export function chunkFrameAt(chunk: QuarterChunkResult | null, tMs: number): QuarterFrame | null {
  const { frameIdx } = resolveFrameAtTime(chunk, tMs);
  return chunk?.frames[frameIdx] ?? null;
}

/** The frame's metrics, only in a ready chunk and only if the frame passes the v1 ten-player rule. */
export function trustedFrameMetrics(
  chunk: QuarterChunkResult | null,
  frame: QuarterFrame | null
): FrameMetrics | null {
  if (chunk?.state !== "ready" || !computeObservedTeamMetrics(chunk.players, frame)) return null;
  return frame?.metrics ?? null;
}

export interface SendQuarterFileOptions {
  file: Blob;
  /** Bytes the server already has. */
  offset: number;
  upload: (offset: number, part: Blob) => Promise<QuarterUploadProgress>;
  onProgress: (uploadedBytes: number) => void;
  /** Checked between parts, so a part in flight always finishes. */
  shouldStop: () => boolean;
}

/** Sends the rest of a file in order. Resolves true once the server has all of it. */
export async function sendQuarterFile({
  file,
  offset,
  upload,
  onProgress,
  shouldStop,
}: SendQuarterFileOptions): Promise<boolean> {
  let position = offset;
  onProgress(position);
  while (position < file.size) {
    if (shouldStop()) return false;
    const next = await upload(position, file.slice(position, position + QUARTER_UPLOAD_PART_BYTES));
    if (next.uploaded_bytes <= position) throw new Error("Upload did not advance");
    position = next.uploaded_bytes;
    onProgress(position);
  }
  return true;
}
