import React, { useRef, useState } from "react";
import { AlertCircle, FileVideo, Loader2, Upload } from "lucide-react";
import { api, ApiClientError } from "../api/client";
import type { Job } from "../types/api";

const MAX_FILE_BYTES = 100_000_000;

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
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const validateFile = (candidate: File): string | null => {
    const isMp4Ext = candidate.name.toLowerCase().endsWith(".mp4");
    const isMp4Mime = candidate.type === "video/mp4" || candidate.type === "";
    if (!isMp4Ext && candidate.type !== "video/mp4") {
      return "MP4 (H.264) 파일만 업로드할 수 있습니다.";
    }
    if (!isMp4Ext && !isMp4Mime) {
      return "지원하지 않는 파일 형식입니다. MP4 파일을 선택해 주세요.";
    }
    if (candidate.size > MAX_FILE_BYTES) {
      return "파일 크기가 100 MB를 초과합니다. 100 MB 이하의 MP4 파일을 선택해 주세요.";
    }
    if (candidate.size === 0) {
      return "빈 파일은 업로드할 수 없습니다.";
    }
    return null;
  };

  const handleSelectFile = (candidate: File | null) => {
    setError(null);
    if (!candidate) {
      setFile(null);
      return;
    }
    const validationError = validateFile(candidate);
    if (validationError) {
      setFile(null);
      setError(validationError);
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
    const dropped = e.dataTransfer.files?.[0] ?? null;
    handleSelectFile(dropped);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || uploading) return;

    const validationError = validateFile(file);
    if (validationError) {
      setError(validationError);
      return;
    }

    setUploading(true);
    setError(null);
    try {
      const job = await api.createJob(file, title.trim() || undefined);
      setFile(null);
      setTitle("");
      if (inputRef.current) {
        inputRef.current.value = "";
      }
      onUploaded(job);
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.status === 413) {
          setError(err.message || "파일 크기가 100 MB 제한을 초과했습니다 (413).");
        } else if (err.status === 415) {
          setError(err.message || "지원하지 않는 영상 형식입니다. MP4 (H.264) 파일을 사용해 주세요 (415).");
        } else if (err.status === 400) {
          setError(err.message || "업로드 요청을 처리할 수 없습니다. 클립 조건을 확인해 주세요 (400).");
        } else {
          setError(err.message || `업로드 중 오류가 발생했습니다 (HTTP ${err.status}).`);
        }
      } else {
        setError("네트워크 오류로 업로드에 실패했습니다. 잠시 후 다시 시도해 주세요.");
      }
    } finally {
      setUploading(false);
    }
  };

  return (
    <section className="rounded border border-rule bg-surface p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="subheading text-base text-ink">새 경기 클립 업로드</h2>
        <span className="text-xs text-muted">
          MP4 (H.264), 최대 30초, 최대 100 MB, 고정 시점 클립
        </span>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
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
                변경
              </button>
            </div>
          ) : (
            <>
              <Upload className="h-6 w-6 text-muted" aria-hidden="true" />
              <p className="text-sm text-ink">
                MP4 클립을 여기에 끌어다 놓거나{" "}
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  disabled={uploading}
                  className="font-semibold text-action underline"
                >
                  파일 선택
                </button>
              </p>
              <p className="text-xs text-muted">
                고정 카메라 시점의 30초 이하 MP4 (H.264) 클립을 권장합니다.
              </p>
            </>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex-1">
            <label htmlFor="clip-title-input" className="sr-only">
              클립 제목 (선택)
            </label>
            <input
              id="clip-title-input"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={120}
              disabled={uploading}
              placeholder="클립 제목 (선택, 최대 120자)"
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
                <span>업로드 중…</span>
              </>
            ) : (
              <>
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>분석 시작</span>
              </>
            )}
          </button>
        </div>
      </form>
    </section>
  );
};
