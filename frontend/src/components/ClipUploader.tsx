import React, { useRef, useState } from "react";
import { AlertCircle, FileVideo, Loader2, RotateCcw, Upload } from "lucide-react";
import { api, ApiClientError } from "../api/client";
import { useLocale, useT } from "../i18n";
import { errorText } from "../lib/serverCopy";
import type { Job } from "../types/api";

const MAX_FILE_BYTES = 100_000_000;
const QUARTERS = ["1Q", "2Q", "3Q", "4Q"];

type FileProblem = "onlyMp4" | "unsupportedFormat" | "tooLarge" | "emptyFile";

/** Kept as data and translated at render, so a visible error follows a language switch. */
type UploadError =
  | { kind: FileProblem | "network" }
  | { kind: "api"; code: string; message: string; status: number };

export interface ClipUploaderProps {
  onUploaded: (job: Job) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const ClipUploader: React.FC<ClipUploaderProps> = ({ onUploaded }) => {
  const t = useT();
  const locale = useLocale();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [gameLabel, setGameLabel] = useState("");
  const [teamLabel, setTeamLabel] = useState("");
  const [quarterLabel, setQuarterLabel] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState<UploadError | null>(null);
  /** Percent sent, or null when nothing is uploading. */
  const [progress, setProgress] = useState<number | null>(null);
  const uploading = progress !== null;

  const validateFile = (candidate: File): FileProblem | null => {
    const isMp4Ext = candidate.name.toLowerCase().endsWith(".mp4");
    const isMp4Mime = candidate.type === "video/mp4" || candidate.type === "";
    if (!isMp4Ext && candidate.type !== "video/mp4") {
      return "onlyMp4";
    }
    if (!isMp4Ext && !isMp4Mime) {
      return "unsupportedFormat";
    }
    if (candidate.size > MAX_FILE_BYTES) {
      return "tooLarge";
    }
    if (candidate.size === 0) {
      return "emptyFile";
    }
    return null;
  };

  const handleSelectFile = (candidate: File | null) => {
    setError(null);
    if (!candidate) {
      setFile(null);
      return;
    }
    const problem = validateFile(candidate);
    if (problem) {
      setFile(null);
      setError({ kind: problem });
      return;
    }
    setFile(candidate);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0] ?? null;
    handleSelectFile(picked);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    if (uploading) return;
    const dropped = e.dataTransfer.files?.[0] ?? null;
    handleSelectFile(dropped);
  };

  const upload = async () => {
    if (!file || uploading) return;

    const problem = validateFile(file);
    if (problem) {
      setError({ kind: problem });
      return;
    }

    setProgress(0);
    setError(null);
    try {
      const job = await api.createJob(file, {
        title,
        gameLabel,
        teamLabel,
        quarterLabel,
        onProgress: setProgress,
      });
      setFile(null);
      setTitle("");
      setGameLabel("");
      setTeamLabel("");
      setQuarterLabel("");
      if (inputRef.current) {
        inputRef.current.value = "";
      }
      onUploaded(job);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError({ kind: "api", code: err.code, message: err.message, status: err.status });
      } else {
        setError({ kind: "network" });
      }
    } finally {
      setProgress(null);
    }
  };

  const describeError = (err: UploadError): string => {
    if (err.kind === "network") return t.uploader.errNetwork;
    if (err.kind !== "api") return t.uploader[err.kind];
    if (err.message) return errorText(err.code, err.message, locale);
    if (err.status === 413) return t.uploader.err413;
    if (err.status === 415) return t.uploader.err415;
    if (err.status === 400) return t.uploader.err400;
    return t.uploader.errHttp(err.status);
  };

  return (
    <section className="rounded border border-rule bg-surface p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="subheading text-base text-ink">{t.uploader.title}</h2>
        <span className="text-xs text-muted">
          {t.uploader.specHint}
        </span>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void upload();
        }}
        className="space-y-3">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={`flex flex-col items-center justify-center gap-2 rounded border border-dashed px-4 py-6 text-center transition-colors ${
            dragActive
              ? "border-action bg-selected"
              : "border-rule bg-ground hover:bg-selected/50"
          }`}
        >
          <input
            ref={inputRef}
            id="clip-file-input"
            type="file"
            accept="video/mp4,.mp4"
            onChange={handleInputChange}
            disabled={uploading}
            className="sr-only"
          />

          {file ? (
            <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-ink">
              <FileVideo className="h-5 w-5 text-action" aria-hidden="true" />
              <span className="font-medium">{file.name}</span>
              <span className="tabular-nums text-xs text-muted">
                ({formatFileSize(file.size)})
              </span>
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                disabled={uploading}
                className="text-xs font-medium text-muted underline hover:text-ink"
              >
                {t.uploader.changeFile}
              </button>
            </div>
          ) : (
            <>
              <Upload className="h-6 w-6 text-muted" aria-hidden="true" />
              <p className="text-sm text-ink">
                {t.uploader.dropPrefix}
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  disabled={uploading}
                  className="font-semibold text-action underline"
                >
                  {t.uploader.pickFile}
                </button>
              </p>
              <p className="text-xs text-muted">
                {t.uploader.recommendHint}
              </p>
            </>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 rounded border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger"
          >
            <AlertCircle className="h-4 w-4 flex-none" aria-hidden="true" />
            <span className="min-w-0 flex-1">{describeError(error)}</span>
            {/* The file is kept after a failed upload; a rejected file has to be replaced instead. */}
            {file && (
              <button
                type="button"
                onClick={() => void upload()}
                className="btn flex-none"
                data-testid="upload-retry"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>{t.landing.retry}</span>
              </button>
            )}
          </div>
        )}

        {progress !== null && (
          <div className="flex items-center gap-3" data-testid="upload-progress">
            <div
              role="progressbar"
              aria-label={t.uploader.progressLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-selected"
            >
              <div
                className="h-full bg-action transition-[width]"
                style={{ width: `${progress}%` }}
              />
            </div>
            <span className="w-10 text-right text-xs tabular-nums text-muted">{progress}%</span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <input
            type="text"
            value={gameLabel}
            onChange={(e) => setGameLabel(e.target.value)}
            maxLength={120}
            disabled={uploading}
            aria-label={t.uploader.gameLabel}
            placeholder={t.uploader.gameLabel}
            className="field max-sm:col-span-2"
          />
          <input
            type="text"
            value={teamLabel}
            onChange={(e) => setTeamLabel(e.target.value)}
            maxLength={120}
            disabled={uploading}
            aria-label={t.uploader.teamLabel}
            placeholder={t.uploader.teamLabel}
            className="field"
          />
          <input
            type="text"
            list="clip-quarter-options"
            value={quarterLabel}
            onChange={(e) => setQuarterLabel(e.target.value)}
            maxLength={64}
            disabled={uploading}
            aria-label={t.uploader.quarterLabel}
            placeholder={t.uploader.quarterPlaceholder}
            className="field"
          />
          <datalist id="clip-quarter-options">
            {QUARTERS.map((quarter) => (
              <option key={quarter} value={quarter} />
            ))}
          </datalist>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex-1">
            <label htmlFor="clip-title-input" className="sr-only">
              {t.uploader.clipTitleLabel}
            </label>
            <input
              id="clip-title-input"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={120}
              disabled={uploading}
              placeholder={t.uploader.clipTitlePlaceholder}
              className="field"
            />
          </div>

          <button
            type="submit"
            disabled={!file || uploading}
            className="btn btn-primary sm:w-auto"
          >
            {uploading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>{t.uploader.uploading}</span>
              </>
            ) : (
              <>
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>{t.uploader.startAnalysis}</span>
              </>
            )}
          </button>
        </div>
      </form>
    </section>
  );
};
