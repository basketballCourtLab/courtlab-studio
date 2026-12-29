import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/serverCopy";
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
  const { t } = useI18n();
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
        setError(t("import.errVersion"));
        setParsedPayload(null);
        setPreviewCount(null);
        return;
      }
      if (!Array.isArray(json.scenes)) {
        setError(t("import.errNoScenes"));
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
      setError(t("import.errInvalidJson", { detail: e instanceof Error ? e.message : String(e) }));
      setParsedPayload(null);
      setPreviewCount(null);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLElement>) => {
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
        title: title.trim() || fileName || t("import.defaultTitle"),
        source_type: sourceType,
        payload: parsedPayload,
      });
      setResultJob(created);
      setJobs((prev) => [created, ...prev.filter((j) => j.job_id !== created.job_id)]);
      if (created.status === "completed" && created.scene_count > 0) {
        onJobLoaded(created);
      }
    } catch (e) {
      setError(errorText(t, e, "import.errFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 max-sm:items-end max-sm:p-0 short:p-2" onClick={onClose}>
      <div
        role="dialog"
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        aria-modal="true"
        aria-labelledby="import-title"
        className="max-h-full w-full max-w-xl overflow-y-auto overscroll-contain rounded border border-rule bg-surface text-[15px] max-sm:max-h-[92dvh] max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-rule bg-surface py-3 pr-2 pl-5 max-lg:sticky max-lg:top-0 max-lg:z-10 max-lg:py-2">
          <div className="py-1">
            <h2 id="import-title" className="text-lg font-[650]">
              {t("import.title")}
            </h2>
            <p className="text-sm text-muted">{t("import.subtitle")}</p>
          </div>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="flex size-11 flex-none items-center justify-center text-muted hover:text-ink"
            aria-label={t("common.close")}
          >
            <X size={20} />
          </button>
        </div>

        <div className="space-y-4 p-5 max-sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <span className="mb-1 block text-sm text-muted">{t("import.fileType")}</span>
              <div className="flex gap-1">
                {(["scenes_json", "video_json"] as JobSourceType[]).map((type) => (
                  <button
                    key={type}
                    type="button"
                    aria-pressed={sourceType === type}
                    onClick={() => setSourceType(type)}
                    className="pick flex-1"
                  >
                    {type === "scenes_json" ? "scenes.json" : "video.json"}
                  </button>
                ))}
              </div>
            </div>
            <label className="block text-sm text-muted">
              {t("import.nameOptional")}
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t("import.namePlaceholder")}
                className="field mt-1"
              />
            </label>
          </div>

          <button
            type="button"
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`flex w-full flex-col items-center rounded border border-dashed px-4 py-8 max-lg:py-5 text-center ${
              dragActive ? "border-ink bg-selected" : "border-muted hover:bg-selected/50"
            }`}
          >
            {parsedPayload ? (
              <>
                <span className="font-semibold">{fileName}</span>
                <span className="mt-1 text-sm text-muted">
                  {t(previewCount === 1 ? "import.foundOne" : "import.foundMany", { count: previewCount ?? 0 })}
                  {previewCount === 0 && ` ${t("import.emptyKept")}`}
                </span>
              </>
            ) : (
              <>
                <span className="font-semibold">{t("import.dropPrompt")}</span>
                <span className="mt-1 text-sm text-muted">{t("import.dropHint")}</span>
              </>
            )}
          </button>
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

          {error && (
            <p role="alert" className="font-semibold break-words text-danger">
              {error}
            </p>
          )}

          {resultJob && (
            <p role="status" className={`font-semibold ${resultJob.status === "completed" ? "" : "text-warn"}`}>
              {resultJob.status === "review_pending"
                ? t("import.resultEmpty")
                : t(resultJob.scene_count === 1 ? "import.resultOne" : "import.resultMany", {
                    count: resultJob.scene_count,
                  })}
            </p>
          )}

          <div className="flex justify-end gap-2 max-sm:*:min-h-12 max-sm:*:flex-1">
            <button type="button" onClick={onClose} className="btn">
              {resultJob?.status === "completed" ? t("common.done") : t("common.cancel")}
            </button>
            <button
              type="button"
              disabled={!parsedPayload || submitting}
              onClick={() => void handleSubmit()}
              className="btn btn-primary"
            >
              {submitting ? t("import.importing") : t("import.submit")}
            </button>
          </div>

          {jobs.length > 0 && (
            <div className="border-t border-rule pt-4">
              <h3 className="mb-1 font-semibold">{t("import.recent")}</h3>
              <div className="max-h-48 overflow-y-auto max-lg:max-h-none">
                {jobs.slice(0, 8).map((job) => (
                  <div key={job.job_id} className="flex min-h-12 items-center justify-between gap-3 border-b border-rule last:border-0">
                    <div className="min-w-0">
                      <div className="truncate">{job.title || job.job_id}</div>
                      <div className="text-[13px] text-muted tabular-nums">
                        {t(job.scene_count === 1 ? "import.recentMetaOne" : "import.recentMetaMany", {
                          type: job.source_type === "video_json" ? "video.json" : "scenes.json",
                          count: job.scene_count,
                        })}
                      </div>
                    </div>
                    {job.status === "completed" && job.scene_count > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          onJobLoaded(job);
                          onClose();
                        }}
                        className="btn"
                      >
                        {t("common.open")}
                      </button>
                    ) : (
                      <span className="text-sm font-semibold text-warn">
                        {job.status === "review_pending" ? t("import.needsReview") : job.status}
                      </span>
                    )}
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
