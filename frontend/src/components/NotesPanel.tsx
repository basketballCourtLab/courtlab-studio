import React, { useMemo, useState } from "react";
import { Loader2, MessageSquarePlus, StickyNote } from "lucide-react";
import { api, ApiClientError } from "../api/client";
import { formatMs } from "../lib/sync";
import type { Note, Scene } from "../types/api";

export interface NotesPanelProps {
  jobId: string;
  scenes: Scene[];
  activeScene: Scene | null;
  currentMs: number;
  notes: Note[];
  activeNoteId: string | null;
  onNoteCreated: (note: Note) => void;
  onSelectNote: (note: Note) => void;
  /** Public demo: new notes stay in this browser and never reach the server. */
  demoMode?: boolean;
  onRequestLogin?: () => void;
}

const LOCAL_NOTE_PREFIX = "local-";

export const NotesPanel: React.FC<NotesPanelProps> = ({
  jobId,
  scenes,
  activeScene,
  currentMs,
  notes,
  activeNoteId,
  onNoteCreated,
  onSelectNote,
  demoMode = false,
  onRequestLogin,
}) => {
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sceneTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of scenes) {
      map.set(s.id, s.title);
    }
    return map;
  }, [scenes]);

  const clampedMs = useMemo(() => {
    if (!activeScene) return currentMs;
    const maxMs =
      activeScene.end_ms > activeScene.start_ms
        ? activeScene.end_ms - 1
        : activeScene.start_ms;
    return Math.max(activeScene.start_ms, Math.min(maxMs, Math.round(currentMs)));
  }, [activeScene, currentMs]);

  const visibleNotes = useMemo(
    () => (demoMode ? [...notes].sort((x, y) => x.t_ms - y.t_ms) : notes),
    [demoMode, notes]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeScene || submitting) return;
    const trimmed = text.trim();
    if (!trimmed) return;

    if (demoMode) {
      setText("");
      setError(null);
      onNoteCreated({
        id: `${LOCAL_NOTE_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        job_id: jobId,
        scene_id: activeScene.id,
        t_ms: clampedMs,
        text: trimmed,
        created_at: new Date().toISOString(),
      });
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const created = await api.createNote(jobId, {
        scene_id: activeScene.id,
        t_ms: clampedMs,
        text: trimmed,
      });
      setText("");
      onNoteCreated(created);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message || `메모 저장 실패 (HTTP ${err.status})`);
      } else {
        setError("네트워크 오류로 메모를 저장하지 못했습니다.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="flex flex-col rounded border border-rule bg-surface p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="subheading flex items-center gap-1.5 text-sm text-ink">
          <StickyNote className="h-4 w-4 text-muted" aria-hidden="true" />
          <span>{demoMode ? "전술 메모" : "코치 메모"}</span>
        </h2>
        <span className="tabular-nums text-xs text-muted">{notes.length}개</span>
      </div>

      {demoMode && (
        <div className="mb-3 rounded border border-rule bg-ground px-3 py-2 text-xs text-muted">
          <p>직접 쓴 메모는 이 브라우저에서만 보이며 새로고침하면 사라집니다.</p>
          {onRequestLogin && (
            <button
              type="button"
              onClick={onRequestLogin}
              className="mt-1 inline-flex min-h-[32px] items-center font-semibold text-action underline underline-offset-2"
            >
              로그인하고 내 영상에 저장하기
            </button>
          )}
        </div>
      )}

      {/* Compose Form */}
      <form onSubmit={handleSubmit} className="space-y-2 border-b border-rule pb-4">
        <div className="flex items-center justify-between gap-2">
          {activeScene ? (
            <span className="inline-flex items-center gap-1.5 rounded bg-selected px-2 py-0.5 text-xs font-medium text-ink">
              <span>{activeScene.title}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{formatMs(clampedMs)}</span>
            </span>
          ) : (
            <span className="text-xs text-muted">
              메모를 남길 장면을 먼저 선택해 주세요.
            </span>
          )}
          <span className="tabular-nums text-[11px] text-muted">
            {text.length} / 2000
          </span>
        </div>

        <label htmlFor="coach-note-textarea" className="sr-only">
          메모 내용
        </label>
        <textarea
          id="coach-note-textarea"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={2000}
          rows={3}
          disabled={!activeScene || submitting}
          placeholder={
            activeScene
              ? demoMode
                ? "이 시점의 스페이싱이나 로테이션을 적어 보세요…"
                : "현재 시점의 스페이싱, 로테이션, 개선 포인트를 기록하세요…"
              : "활성 장면이 없어 메모를 작성할 수 없습니다."
          }
          className="field resize-y"
        />

        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={!activeScene || !text.trim() || submitting}
            className="btn btn-primary !min-h-[38px] text-sm"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>저장 중…</span>
              </>
            ) : (
              <>
                <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
                <span>{demoMode ? "임시 메모 추가" : "메모 저장"}</span>
              </>
            )}
          </button>
        </div>
      </form>

      {/* Saved Notes List */}
      <div className="mt-3 flex-1 space-y-2">
        {notes.length === 0 ? (
          <p className="py-4 text-center text-xs text-muted">
            저장된 메모가 없습니다. 타임라인에서 원하는 시점을 맞춰 메모를 남겨 보세요.
          </p>
        ) : (
          <div className="group-box">
            {visibleNotes.map((note) => {
              const isSelected = activeNoteId === note.id;
              const isLocal = note.id.startsWith(LOCAL_NOTE_PREFIX);
              const sceneTitle = sceneTitleById.get(note.scene_id) ?? note.scene_id;
              return (
                <button
                  key={note.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelectNote(note)}
                  className="flex w-full flex-col gap-1 px-3 py-2.5 text-left"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="text-xs font-semibold text-ink">{sceneTitle}</span>
                      {demoMode && (
                        <span
                          className={`flex-none rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                            isLocal ? "border-warn/40 text-warn" : "border-rule text-muted"
                          }`}
                        >
                          {isLocal ? "임시" : "예시"}
                        </span>
                      )}
                    </span>
                    <span className="rounded bg-ground px-1.5 py-0.5 tabular-nums text-[11px] font-medium text-muted">
                      {formatMs(note.t_ms)}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap text-sm text-ink">
                    {note.text}
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
