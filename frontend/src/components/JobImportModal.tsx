import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileJson,
  Upload,
  X,
} from "lucide-react";
import { api } from "../api/client";
import type { JobRecord, JobSourceType } from "../types/studio";

interface JobImportModalProps {
  open: boolean;
  onClose: () => void;
  onJobLoaded: (job: JobRecord) => void;
}

export const JobImportModal: React.FC<JobImportModalProps> = ({
  open,
  onClose,
  onJobLoaded,
}) => {
  const [sourceType, setSourceType] = useState<JobSourceType>("scenes_json");
  const [title, setTitle] = useState("");
  const [parsedPayload, setParsedPayload] = useState<Record<string, unknown> | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [previewCount, setPreviewCount] = useState<number | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultJob, setResultJob] = useState<JobRecord | null>(null);
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setResultJob(null);
    api
      .listJobs()
      .then((list) => setJobs(Array.isArray(list) ? list : []))
      .catch(() => {});
  }, [open]);

  if (!open) return null;

  const parseFile = async (file: File) => {
    setError(null);
    setResultJob(null);
    try {
      const text = await file.text();
      const json = JSON.parse(text) as Record<string, unknown>;
      if (json.version !== 1) {
        setError("CONTRACT v1 호환 오류: 최상위 `version: 1` 필드가 필요합니다.");
        setParsedPayload(null);
        setPreviewCount(null);
        return;
      }
      if (!Array.isArray(json.scenes)) {
        setError("CONTRACT v1 호환 오류: `scenes` 배열이 필요합니다.");
        setParsedPayload(null);
        setPreviewCount(null);
        return;
      }
      setParsedPayload(json);
      setFileName(file.name);
      setPreviewCount(json.scenes.length);
      if (!title) {
        setTitle(file.name.replace(/\.json$/i, ""));
      }
      if (file.name.toLowerCase().includes("video")) {
        setSourceType("video_json");
      }
    } catch (e) {
      setError(`JSON 파싱 실패: ${e instanceof Error ? e.message : String(e)}`);
      setParsedPayload(null);
      setPreviewCount(null);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void parseFile(file);
  };

  const handleSubmit = async () => {
    if (!parsedPayload) return;
    setSubmitting(true);
    setError(null);
    try {
      const created = await api.createJob({
        title: title.trim() || fileName || "Uploaded JSON",
        source_type: sourceType,
        payload: parsedPayload,
      });
      setResultJob(created);
      setJobs((prev) => [created, ...prev.filter((j) => j.job_id !== created.job_id)]);
      if (created.status === "completed" && created.scene_count > 0) {
        onJobLoaded(created);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "업로드 요청 실패");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-xl border border-[#2C3645] bg-[#151A21] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#252D38] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <FileJson className="h-4 w-4 text-[#4CE0CE]" />
            <div>
              <h2 className="text-[14px] font-semibold text-[#F1F3F5]">
                CONTRACT v1 JSON 업로드
              </h2>
              <p className="text-[11px] text-[#8A95A5]">
                courtlab-ai 호환 <code className="text-[#CBD5E1]">scenes.json</code> 또는{" "}
                <code className="text-[#CBD5E1]">video.json</code> 파일을 검증·로드합니다.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[#8A95A5] hover:bg-white/10 hover:text-white"
            aria-label="닫기"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 p-5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#9AA5B4]">
                입력 유형
              </label>
              <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#252D38] bg-[#0F141B] p-1">
                <button
                  type="button"
                  onClick={() => setSourceType("scenes_json")}
                  className={`rounded-md py-1.5 text-[11.5px] font-medium transition-colors ${
                    sourceType === "scenes_json"
                      ? "bg-[#252D38] text-[#F1F3F5]"
                      : "text-[#8A95A5] hover:text-[#CBD5E1]"
                  }`}
                >
                  scenes.json
                </button>
                <button
                  type="button"
                  onClick={() => setSourceType("video_json")}
                  className={`rounded-md py-1.5 text-[11.5px] font-medium transition-colors ${
                    sourceType === "video_json"
                      ? "bg-[#252D38] text-[#F1F3F5]"
                      : "text-[#8A95A5] hover:text-[#CBD5E1]"
                  }`}
                >
                  video.json
                </button>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#9AA5B4]">
                Job 이름 (선택)
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="예: 12/29 경기 하이라이트"
                className="w-full rounded-lg border border-[#252D38] bg-[#0F141B] px-3 py-1.5 text-[12px] text-[#F1F3F5] placeholder-[#525E70] focus:border-[#4CE0CE] focus:outline-none"
              />
            </div>
          </div>

          {/* Drop zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-7 text-center transition-colors ${
              dragActive
                ? "border-[#4CE0CE] bg-[#4CE0CE]/10"
                : parsedPayload
                  ? "border-emerald-500/50 bg-emerald-500/5"
                  : "border-[#334052] bg-[#0F141B] hover:border-[#4CE0CE]/60"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void parseFile(file);
              }}
            />
            <Upload
              className={`mb-2 h-6 w-6 ${
                parsedPayload ? "text-emerald-400" : "text-[#687385]"
              }`}
            />
            {parsedPayload ? (
              <>
                <div className="text-[12.5px] font-medium text-emerald-300">
                  {fileName} (version: 1 검증 완료)
                </div>
                <div className="mt-1 font-mono-num text-[11px] text-[#9AA5B4]">
                  감지된 장면 수: <strong className="text-[#F1F3F5]">{previewCount}</strong>개
                  {previewCount === 0 && " — 빈 결과는 검토 대기(review_pending)로 등록됩니다"}
                </div>
              </>
            ) : (
              <>
                <div className="text-[12.5px] font-medium text-[#E2E8F0]">
                  JSON 파일을 여기로 끌어다 놓거나 클릭해 선택하세요
                </div>
                <div className="mt-1 text-[11px] text-[#687385]">
                  필수 스키마: version=1, scenes[], actual(1/6×10×2), paths(3×5×10×2)
                </div>
              </>
            )}
          </div>

          {/* Error */}
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-[11.5px] text-[#FCA5A5]">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Result status */}
          {resultJob && (
            <div
              className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2.5 text-[11.5px] ${
                resultJob.status === "review_pending"
                  ? "border-[#F59E0B]/50 bg-[#F59E0B]/10 text-[#FCD34D]"
                  : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
              }`}
            >
              <div className="flex items-start gap-2">
                {resultJob.status === "review_pending" ? (
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
                ) : (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                )}
                <div>
                  <div className="flex items-center gap-2 font-semibold">
                    <span>
                      {resultJob.status === "review_pending"
                        ? "검토 대기 (review_pending)"
                        : "업로드 완료 (completed)"}
                    </span>
                    <span className="font-mono-num rounded bg-black/25 px-1.5 py-0.5 text-[10px]">
                      {resultJob.scene_count} 장면
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] opacity-90">
                    {resultJob.status === "review_pending"
                      ? "빈 결과(scenes=[])가 감지되어 CONTRACT v1 규칙에 따라 검토 대기로 저장되었습니다."
                      : `Job ID: ${resultJob.job_id} · 탐색기에서 바로 열람할 수 있습니다.`}
                  </div>
                </div>
              </div>
              {resultJob.status === "completed" && (
                <button
                  type="button"
                  onClick={onClose}
                  className="shrink-0 rounded-md bg-emerald-500/20 px-2.5 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/30"
                >
                  확인
                </button>
              )}
            </div>
          )}

          {/* Action buttons */}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#252D38] px-3.5 py-1.5 text-[12px] text-[#CBD5E1] hover:bg-white/5"
            >
              닫기
            </button>
            <button
              type="button"
              disabled={!parsedPayload || submitting}
              onClick={() => void handleSubmit()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF9225] px-4 py-1.5 text-[12px] font-semibold text-[#0D1014] transition-colors hover:bg-[#FFA246] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Upload className="h-3.5 w-3.5" />
              {submitting ? "업로드 중..." : "서버 Job 등록"}
            </button>
          </div>

          {/* Recent jobs */}
          {jobs.length > 0 && (
            <div className="border-t border-[#252D38] pt-3">
              <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-[#687385]">
                최근 등록된 Jobs ({jobs.length})
              </div>
              <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                {jobs.slice(0, 8).map((job) => (
                  <div
                    key={job.job_id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#252D38] bg-[#0F141B] px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[#E2E8F0]">
                        {job.title || job.job_id}
                      </div>
                      <div className="font-mono-num text-[10px] text-[#687385]">
                        {job.source_type} · {job.scene_count} 장면
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          job.status === "review_pending"
                            ? "border border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]"
                            : job.status === "completed"
                              ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                              : "border border-[#EF4444]/40 bg-[#EF4444]/10 text-[#F87171]"
                        }`}
                      >
                        {job.status === "review_pending" ? "검토 대기" : job.status}
                      </span>
                      {job.status === "completed" && job.scene_count > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            onJobLoaded(job);
                            onClose();
                          }}
                          className="rounded border border-[#334052] px-2 py-0.5 text-[10px] text-[#CBD5E1] hover:border-[#4CE0CE] hover:text-white"
                        >
                          불러오기
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
