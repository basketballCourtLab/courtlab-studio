import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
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
        setError("This file does not say version 1, so it cannot be imported.");
        setParsedPayload(null);
        setPreviewCount(null);
        return;
      }
      if (!Array.isArray(json.scenes)) {
        setError("This file has no list of scenes.");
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
      setError(`This file is not valid JSON. ${e instanceof Error ? e.message : String(e)}`);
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
      setError(e instanceof Error ? e.message : "The file could not be imported.");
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
              Import plays
            </h2>
            <p className="text-sm text-muted">A scenes.json or video.json file from courtlab-ai, version 1.</p>
          </div>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="flex size-11 flex-none items-center justify-center text-muted hover:text-ink"
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>

        <div className="space-y-4 p-5 max-sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <span className="mb-1 block text-sm text-muted">File type</span>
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
              Name (optional)
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Dec 29 highlights"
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
                  {previewCount} play{previewCount === 1 ? "" : "s"} found.
                  {previewCount === 0 && " An empty file is kept for review."}
                </span>
              </>
            ) : (
              <>
                <span className="font-semibold">Drop a JSON file here, or click to choose one</span>
                <span className="mt-1 text-sm text-muted">
                  It needs version 1 and a list of scenes with tracked positions and model paths.
                </span>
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
            <p role="alert" className="font-semibold text-danger">
              {error}
            </p>
          )}

          {resultJob && (
            <p role="status" className={`font-semibold ${resultJob.status === "completed" ? "" : "text-warn"}`}>
              {resultJob.status === "review_pending"
                ? "The file has no plays. It was saved and marked for review."
                : `Imported ${resultJob.scene_count} play${resultJob.scene_count === 1 ? "" : "s"}. They are in the list now.`}
            </p>
          )}

          <div className="flex justify-end gap-2 max-sm:*:min-h-12 max-sm:*:flex-1">
            <button type="button" onClick={onClose} className="btn">
              {resultJob?.status === "completed" ? "Done" : "Cancel"}
            </button>
            <button
              type="button"
              disabled={!parsedPayload || submitting}
              onClick={() => void handleSubmit()}
              className="btn btn-primary"
            >
              {submitting ? "Importing" : "Import"}
            </button>
          </div>

          {jobs.length > 0 && (
            <div className="border-t border-rule pt-4">
              <h3 className="mb-1 font-semibold">Recent imports</h3>
              <div className="max-h-48 overflow-y-auto max-lg:max-h-none">
                {jobs.slice(0, 8).map((job) => (
                  <div key={job.job_id} className="flex min-h-12 items-center justify-between gap-3 border-b border-rule last:border-0">
                    <div className="min-w-0">
                      <div className="truncate">{job.title || job.job_id}</div>
                      <div className="text-[13px] text-muted tabular-nums">
                        {job.source_type === "video_json" ? "video.json" : "scenes.json"}, {job.scene_count} play
                        {job.scene_count === 1 ? "" : "s"}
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
                        Open
                      </button>
                    ) : (
                      <span className="text-sm font-semibold text-warn">
                        {job.status === "review_pending" ? "Needs review" : job.status}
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
