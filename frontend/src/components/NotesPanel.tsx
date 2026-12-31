import React, { useMemo, useState } from "react";
import { Loader2, MessageSquarePlus, StickyNote } from "lucide-react";
import { api, ApiClientError } from "../api/client";
import { useLocale, useT } from "../i18n";
import { errorText, noteText, serverText } from "../lib/serverCopy";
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

/** Kept as data and translated at render, so a visible error follows a language switch. */
type NoteError =
  | { kind: "api"; code: string; message: string; status: number }
  | { kind: "network" };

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
  const t = useT();
  const locale = useLocale();
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<NoteError | null>(null);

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
        setError({ kind: "api", code: err.code, message: err.message, status: err.status });
      } else {
        setError({ kind: "network" });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const describeError = (err: NoteError): string => {
    if (err.kind === "network") return t.notes.saveFailedNetwork;
    return err.message
      ? errorText(err.code, err.message, locale)
      : t.notes.saveFailedHttp(err.status);
  };

  return (
    <section className="flex flex-col rounded border border-rule bg-surface p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="subheading flex items-center gap-1.5 text-sm text-ink">
          <StickyNote className="h-4 w-4 text-muted" aria-hidden="true" />
          <span>{demoMode ? t.notes.tacticalTitle : t.notes.coachTitle}</span>
        </h2>
        <span className="tabular-nums text-xs text-muted">{t.notes.count(notes.length)}</span>
      </div>

      {demoMode && (
        <div className="mb-3 rounded border border-rule bg-ground px-3 py-2 text-xs text-muted">
          <p>{t.notes.sandboxNotice}</p>
          {onRequestLogin && (
            <button
              type="button"
              onClick={onRequestLogin}
              className="mt-1 inline-flex min-h-[32px] items-center font-semibold text-action underline underline-offset-2"
            >
              {t.notes.loginToSave}
            </button>
          )}
        </div>
      )}

      {/* Compose Form */}
      <form onSubmit={handleSubmit} className="space-y-2 border-b border-rule pb-4">
        <div className="flex items-center justify-between gap-2">
          {activeScene ? (
            <span className="inline-flex items-center gap-1.5 rounded bg-selected px-2 py-0.5 text-xs font-medium text-ink">
              <span>{serverText(activeScene.title, locale)}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{formatMs(clampedMs)}</span>
            </span>
          ) : (
            <span className="text-xs text-muted">
              {t.notes.selectSceneFirst}
            </span>
          )}
          <span className="tabular-nums text-[11px] text-muted">
            {text.length} / 2000
          </span>
        </div>

        <label htmlFor="coach-note-textarea" className="sr-only">
          {t.notes.contentLabel}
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
                ? t.notes.placeholderDemo
                : t.notes.placeholderCoach
              : t.notes.placeholderNoScene
          }
          className="field resize-y"
        />

        {error && (
          <p role="alert" className="text-xs text-danger">
            {describeError(error)}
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
                <span>{t.notes.saving}</span>
              </>
            ) : (
              <>
                <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
                <span>{demoMode ? t.notes.addLocal : t.notes.saveNote}</span>
              </>
            )}
          </button>
        </div>
      </form>

      {/* Saved Notes List */}
      <div className="mt-3 flex-1 space-y-2">
        {notes.length === 0 ? (
          <p className="py-4 text-center text-xs text-muted">
            {t.notes.empty}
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
                      <span className="text-xs font-semibold text-ink">{serverText(sceneTitle, locale)}</span>
                      {demoMode && (
                        <span
                          className={`flex-none rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                            isLocal ? "border-warn/40 text-warn" : "border-rule text-muted"
                          }`}
                        >
                          {isLocal ? t.notes.localTag : t.notes.sampleTag}
                        </span>
                      )}
                    </span>
                    <span className="rounded bg-ground px-1.5 py-0.5 tabular-nums text-[11px] font-medium text-muted">
                      {formatMs(note.t_ms)}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap text-sm text-ink">
                    {noteText(note, locale)}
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
