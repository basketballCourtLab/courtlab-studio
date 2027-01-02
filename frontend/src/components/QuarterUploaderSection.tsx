import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ChevronRight,
  FileVideo,
  Info,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Upload,
} from "lucide-react";
import { api, ApiClientError } from "../api/client";
import { useLocale, useT } from "../i18n";
import { BADGE, formatPct, QUARTER_STATE_CLASS, WARN_BADGE } from "../lib/jobBadges";
import { isQuarterJobPolling, QUARTER_POLL_MS, sendQuarterFile } from "../lib/quarter";
import { errorText } from "../lib/serverCopy";
import type { CapabilitiesLimits, CapabilitiesResponse, QuarterJob } from "../types/api";

export interface QuarterUploaderSectionProps {
  capabilities: CapabilitiesResponse | null;
  onOpenQuarterJob: (quarterJobId: string) => void;
  onUnauthenticated: () => void;
}

/** The planned limits, for when the server has not reported its own. */
const TARGET_LIMITS: CapabilitiesLimits = {
  clip_max_duration_ms: 30_000,
  clip_max_upload_bytes: 100_000_000,
  quarter_max_duration_ms: 1_800_000,
  quarter_max_upload_bytes: 2_000_000_000,
  quarter_chunk_duration_ms: 30_000,
  quarter_overlap_ms: 2000,
};

const QUARTERS = ["1Q", "2Q", "3Q", "4Q"];
const TITLE_MAX = 120;

/** Kept as data and translated at render, so a visible error follows a language switch. */
type UploadError =
  | { kind: "onlyMp4" | "emptyFile" | "tooLarge" | "tooLong" | "network" }
  | { kind: "api"; code: string; message: string };

/** One upload. The file and job stay here while paused or failed, so it can go on. */
interface Transfer {
  file: File;
  jobId: string;
  uploadedBytes: number;
  /** `pausing` lasts until the part in flight has arrived. */
  phase: "sending" | "pausing" | "stopped";
}

function toUploadError(err: unknown): UploadError {
  return err instanceof ApiClientError
    ? { kind: "api", code: err.code, message: err.message }
    : { kind: "network" };
}

const isUnauthenticated = (err: unknown): boolean =>
  err instanceof ApiClientError && err.status === 401;

/** Decimal units, like the server's limits. */
function formatBytes(bytes: number): string {
  const [value, unit] = bytes >= 1e9 ? [bytes / 1e9, "GB"] : [bytes / 1e6, "MB"];
  return `${Math.round(value * 10) / 10} ${unit}`;
}

const formatMinutes = (ms: number): string => String(Math.round(ms / 6000) / 10);

/** Null when the browser cannot tell; the server checks again after the upload. */
function readDurationMs(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    const finish = (value: number | null) => {
      window.clearTimeout(timer);
      video.removeAttribute("src");
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), 5000);
    video.preload = "metadata";
    video.onloadedmetadata = () =>
      finish(Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : null);
    video.onerror = () => finish(null);
    video.src = url;
  });
}

function QuarterDisabledCard({ limits }: { limits: CapabilitiesLimits }) {
  const t = useT();
  return (
    <section
      aria-labelledby="quarter-title"
      className="rounded border border-dashed border-rule bg-ground px-4 py-3 text-sm text-muted"
      data-testid="quarter-disabled"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="quarter-title" className="subheading text-sm">
          {t.quarter.title}
        </h2>
        <span className={`${BADGE} border-rule bg-surface`}>{t.quarter.disabledBadge}</span>
      </div>
      <p className="mt-1.5">
        {t.quarter.disabledDesc(
          formatMinutes(limits.quarter_max_duration_ms),
          formatBytes(limits.quarter_max_upload_bytes),
          String(limits.quarter_chunk_duration_ms / 1000),
          String(limits.quarter_overlap_ms / 1000)
        )}
      </p>
      <p className="mt-1">
        {t.quarter.disabledReason}{" "}
        <code className="text-xs [overflow-wrap:anywhere]">COURTLAB_QUARTER_MODE_ENABLED=false</code>
      </p>
    </section>
  );
}

function QuarterJobRow({ job, onOpen }: { job: QuarterJob; onOpen: () => void }) {
  const t = useT();
  const locale = useLocale();
  const labels = [job.game_label, job.team_label, job.quarter_label].filter(Boolean);
  const isSynthetic = job.is_synthetic !== false || !job.real_inference_enabled;

  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full min-w-0 items-center justify-between gap-3 px-3.5 py-3 text-left"
      data-testid="quarter-job-row"
    >
      <span className="block min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="max-w-full truncate text-sm font-semibold text-ink">{job.title}</span>
          <span className={`${BADGE} ${QUARTER_STATE_CLASS[job.state]}`}>
            {(job.state === "queued" || job.state === "processing") && (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            )}
            {t.quarter.state[job.state]}
          </span>
          {isSynthetic && <span className={WARN_BADGE}>{t.quarter.syntheticBadge}</span>}
        </span>

        {labels.length > 0 && (
          <span className="mt-1.5 flex flex-wrap gap-1.5">
            {labels.map((label, i) => (
              <span
                key={i}
                className={`${BADGE} max-w-full border-rule bg-ground text-ink [overflow-wrap:anywhere]`}
              >
                {label}
              </span>
            ))}
          </span>
        )}

        <span className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-muted">
          <span>
            {t.quarter.processed} {formatPct(job.processed_coverage_pct)}%
          </span>
          <span>
            {t.quarter.validTen} {formatPct(job.valid_10player_coverage_pct)}%
          </span>
          <span>
            {t.quarter.chunkCounts(job.completed_chunks, job.chunk_count, job.failed_chunks)}
          </span>
        </span>

        {job.error && (
          <span className="mt-1 block text-xs text-danger">
            {errorText(job.error.code, job.error.message, locale)}
          </span>
        )}
      </span>
      <ChevronRight className="h-4 w-4 flex-none text-muted" aria-hidden="true" />
    </button>
  );
}

function QuarterWorkspace({
  capabilities,
  onOpenQuarterJob,
  onUnauthenticated,
}: QuarterUploaderSectionProps & { capabilities: CapabilitiesResponse }) {
  const t = useT();
  const locale = useLocale();
  const { limits } = capabilities;
  const inputRef = useRef<HTMLInputElement | null>(null);

  /** Null while loading. */
  const [jobs, setJobs] = useState<QuarterJob[] | null>(null);
  const [listError, setListError] = useState<UploadError | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [gameLabel, setGameLabel] = useState("");
  const [teamLabel, setTeamLabel] = useState("");
  const [quarterLabel, setQuarterLabel] = useState("");
  const [creating, setCreating] = useState(false);
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [error, setError] = useState<UploadError | null>(null);
  const [finished, setFinished] = useState(false);

  /** Set by Pause and on unmount; the loop reads it between parts. */
  const stopRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopRef.current = true;
    };
  }, []);

  const loadJobs = useCallback(async () => {
    try {
      const items = await api.listQuarterJobs();
      if (!mountedRef.current) return;
      setJobs(items);
      setListError(null);
    } catch (err) {
      if (!mountedRef.current) return;
      if (isUnauthenticated(err)) onUnauthenticated();
      else setListError(toUploadError(err));
    }
  }, [onUnauthenticated]);

  useEffect(() => void loadJobs(), [loadJobs]);

  const polling = jobs?.some(isQuarterJobPolling) ?? false;
  useEffect(() => {
    if (!polling) return;
    const timer = window.setInterval(() => void loadJobs(), QUARTER_POLL_MS);
    return () => window.clearInterval(timer);
  }, [polling, loadJobs]);

  const unfinished = creating || transfer !== null;
  useEffect(() => {
    if (!unfinished) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unfinished]);

  const resetForm = () => {
    setTransfer(null);
    setError(null);
    setFile(null);
    setTitle("");
    setGameLabel("");
    setTeamLabel("");
    setQuarterLabel("");
    if (inputRef.current) inputRef.current.value = "";
  };

  /** `offset` null asks the server where to go on. */
  const send = async (jobId: string, source: File, offset: number | null) => {
    stopRef.current = false;
    setError(null);
    setTransfer((prev) => ({
      file: source,
      jobId,
      uploadedBytes: offset ?? prev?.uploadedBytes ?? 0,
      phase: "sending",
    }));
    try {
      const done = await sendQuarterFile({
        file: source,
        offset: offset ?? (await api.getQuarterUploadProgress(jobId)).uploaded_bytes,
        upload: (position, part) => api.uploadQuarterChunk(jobId, position, part),
        onProgress: (uploadedBytes) =>
          setTransfer((prev) => prev && { ...prev, uploadedBytes }),
        shouldStop: () => stopRef.current,
      });
      if (!mountedRef.current) return;
      if (done) {
        resetForm();
        setFinished(true);
      } else {
        setTransfer((prev) => prev && { ...prev, phase: "stopped" });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      if (isUnauthenticated(err)) {
        onUnauthenticated();
        return;
      }
      setError(toUploadError(err));
      setTransfer((prev) => prev && { ...prev, phase: "stopped" });
    }
    await loadJobs();
  };

  const handlePick = (picked: File | null) => {
    setFinished(false);
    setError(null);
    setFile(null);
    if (!picked) return;
    if (!picked.name.toLowerCase().endsWith(".mp4") && picked.type !== "video/mp4") {
      setError({ kind: "onlyMp4" });
    } else if (picked.size === 0) {
      setError({ kind: "emptyFile" });
    } else if (picked.size > limits.quarter_max_upload_bytes) {
      setError({ kind: "tooLarge" });
    } else {
      setFile(picked);
    }
  };

  const handleStart = async () => {
    if (!file || unfinished) return;
    setCreating(true);
    setError(null);
    setFinished(false);
    let job: QuarterJob;
    try {
      const durationMs = await readDurationMs(file);
      if (!mountedRef.current) return;
      if (durationMs !== null && durationMs > limits.quarter_max_duration_ms) {
        setError({ kind: "tooLong" });
        return;
      }
      job = await api.createQuarterJob({
        // The server needs a title; the file name stands in for a missing one.
        title: title.trim() || file.name.replace(/\.mp4$/i, "").trim().slice(0, TITLE_MAX) || "MP4",
        total_bytes: file.size,
        expected_duration_ms: durationMs || null,
        game_label: gameLabel.trim() || null,
        team_label: teamLabel.trim() || null,
        quarter_label: quarterLabel.trim() || null,
      });
    } catch (err) {
      if (!mountedRef.current) return;
      if (isUnauthenticated(err)) onUnauthenticated();
      else setError(toUploadError(err));
      return;
    } finally {
      if (mountedRef.current) setCreating(false);
    }
    if (!mountedRef.current) return;
    void loadJobs();
    await send(job.id, file, job.uploaded_bytes);
  };

  const handlePause = () => {
    stopRef.current = true;
    setTransfer((prev) => prev && { ...prev, phase: "pausing" });
  };

  const handleOpen = (jobId: string) => {
    if (unfinished && !window.confirm(t.quarter.leaveConfirm)) return;
    onOpenQuarterJob(jobId);
  };

  const describeError = (err: UploadError): string => {
    switch (err.kind) {
      case "api":
        return errorText(err.code, err.message, locale);
      case "network":
        return t.quarter.networkError;
      case "tooLarge":
        return t.quarter.tooLarge(formatBytes(limits.quarter_max_upload_bytes));
      case "tooLong":
        return t.quarter.tooLong(formatMinutes(limits.quarter_max_duration_ms));
      default:
        return t.quarter[err.kind];
    }
  };

  const pct = transfer ? Math.floor((100 * transfer.uploadedBytes) / transfer.file.size) : 0;

  return (
    <section
      aria-labelledby="quarter-title"
      className="space-y-4 rounded border border-rule bg-surface p-4 sm:p-5"
      data-testid="quarter-section"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h2 id="quarter-title" className="subheading text-base text-ink">
          {t.quarter.title}
        </h2>
        {!capabilities.quarter_real_inference_enabled && (
          <span className={WARN_BADGE}>{t.quarter.prototype}</span>
        )}
        <span className="text-xs text-muted sm:ml-auto">
          {t.quarter.limitHint(
            formatMinutes(limits.quarter_max_duration_ms),
            formatBytes(limits.quarter_max_upload_bytes)
          )}
        </span>
      </div>

      {!capabilities.quarter_real_inference_enabled && (
        <p
          role="note"
          className="rounded border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-ink"
        >
          {t.quarter.mockNotice}
        </p>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleStart();
        }}
        className="space-y-3"
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={TITLE_MAX}
            disabled={unfinished}
            aria-label={t.quarter.titleLabel}
            placeholder={t.quarter.titleLabel}
            className="field"
          />
          <input
            type="text"
            value={gameLabel}
            onChange={(e) => setGameLabel(e.target.value)}
            maxLength={120}
            disabled={unfinished}
            aria-label={t.uploader.gameLabel}
            placeholder={t.uploader.gameLabel}
            className="field"
          />
          <input
            type="text"
            value={teamLabel}
            onChange={(e) => setTeamLabel(e.target.value)}
            maxLength={120}
            disabled={unfinished}
            aria-label={t.uploader.teamLabel}
            placeholder={t.uploader.teamLabel}
            className="field"
          />
          <input
            type="text"
            list="quarter-options"
            value={quarterLabel}
            onChange={(e) => setQuarterLabel(e.target.value)}
            maxLength={64}
            disabled={unfinished}
            aria-label={t.uploader.quarterLabel}
            placeholder={t.uploader.quarterPlaceholder}
            className="field"
          />
          <datalist id="quarter-options">
            {QUARTERS.map((quarter) => (
              <option key={quarter} value={quarter} />
            ))}
          </datalist>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept="video/mp4,.mp4"
          onChange={(e) => handlePick(e.target.files?.[0] ?? null)}
          disabled={unfinished}
          className="hidden"
          data-testid="quarter-file-input"
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn max-sm:w-full"
            onClick={() => inputRef.current?.click()}
            disabled={unfinished}
          >
            <FileVideo className="h-4 w-4" aria-hidden="true" />
            <span>{t.quarter.pickFile}</span>
          </button>
          {file && (
            <span className="min-w-0 text-sm text-ink [overflow-wrap:anywhere]">
              {file.name}{" "}
              <span className="text-xs tabular-nums text-muted">({formatBytes(file.size)})</span>
            </span>
          )}
          {!transfer && (
            <button
              type="submit"
              disabled={!file || creating}
              className="btn btn-primary max-sm:w-full sm:ml-auto"
              data-testid="quarter-upload"
            >
              {creating ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{t.quarter.start}</span>
            </button>
          )}
        </div>
      </form>

      {transfer && (
        <div className="space-y-2" data-testid="quarter-transfer">
          <div className="flex items-center gap-3">
            <div
              role="progressbar"
              aria-label={t.quarter.progressLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-selected"
            >
              <div className="h-full bg-action" style={{ width: `${pct}%` }} />
            </div>
            <span className="flex-none text-xs tabular-nums text-muted">
              {pct}% · {formatBytes(transfer.uploadedBytes)} / {formatBytes(transfer.file.size)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 flex-1 basis-56 text-xs text-muted" aria-live="polite">
              {transfer.phase === "stopped" && !error && `${t.quarter.paused} `}
              {t.quarter.keepOpen}
            </p>
            {transfer.phase === "stopped" ? (
              <>
                <button type="button" className="btn" onClick={resetForm}>
                  {t.quarter.newUpload}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void send(transfer.jobId, transfer.file, null)}
                  data-testid="quarter-resume"
                >
                  <Play className="h-4 w-4" aria-hidden="true" />
                  <span>{t.quarter.resume}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn"
                onClick={handlePause}
                disabled={transfer.phase === "pausing"}
                data-testid="quarter-pause"
              >
                <Pause className="h-4 w-4" aria-hidden="true" />
                <span>{transfer.phase === "pausing" ? t.quarter.pausing : t.quarter.pause}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
          <span className="min-w-0">{describeError(error)}</span>
        </p>
      )}
      {finished && (
        <p role="status" className="flex items-center gap-2 text-sm text-ink">
          <Info className="h-4 w-4 flex-none text-action" aria-hidden="true" />
          <span>{t.quarter.uploaded}</span>
        </p>
      )}

      <div>
        <h3 className="subheading mb-2 text-sm text-ink">{t.quarter.listTitle}</h3>
        {listError && (
          <div role="alert" className="mb-2 flex flex-wrap items-center gap-3 text-sm text-danger">
            <span>
              {listError.kind === "api" ? describeError(listError) : t.quarter.listError}
            </span>
            <button type="button" className="btn" onClick={() => void loadJobs()}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>{t.landing.retry}</span>
            </button>
          </div>
        )}
        {jobs === null ? (
          !listError && <p className="text-sm text-muted">{t.quarter.listLoading}</p>
        ) : jobs.length === 0 ? (
          <p className="text-sm text-muted">{t.quarter.listEmpty}</p>
        ) : (
          <div className="group-box">
            {jobs.map((job) => (
              <QuarterJobRow key={job.id} job={job} onOpen={() => handleOpen(job.id)} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export const QuarterUploaderSection: React.FC<QuarterUploaderSectionProps> = (props) => {
  const { capabilities } = props;
  return capabilities?.quarter_mode_enabled ? (
    <QuarterWorkspace {...props} capabilities={capabilities} />
  ) : (
    <QuarterDisabledCard limits={capabilities?.limits ?? TARGET_LIMITS} />
  );
};
