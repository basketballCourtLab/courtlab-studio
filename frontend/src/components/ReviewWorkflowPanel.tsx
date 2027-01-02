import React, { useId, useMemo, useState } from "react";
import { ClipboardCheck, Loader2 } from "lucide-react";
import { api, ApiClientError } from "../api/client";
import { useLocale, useT } from "../i18n";
import {
  buildTimelineEvents,
  isTacticalKind,
  resolveScenePlayers,
  sceneReviewsNewestFirst,
} from "../lib/coachMetrics";
import { errorText, playerLabel, serverText } from "../lib/serverCopy";
import { formatMs } from "../lib/sync";
import type {
  Result,
  ReviewDecisionStatus,
  RosterAssignment,
  Scene,
  SceneReviewInput,
  SceneReviewRecord,
  SceneSlot,
  TacticalEventDecision,
  TeamSide,
} from "../types/api";
import { eventSourceLabel, ReviewStatusBadge } from "./TimelineEventBrowser";

export interface ReviewWorkflowPanelProps {
  jobId: string;
  result: Result;
  scene: Scene | null;
  reviews: SceneReviewRecord[];
  onReviewSaved: (record: SceneReviewRecord) => void;
  readOnly?: boolean;
}

type Decision = TacticalEventDecision["decision"];
interface SlotChoice {
  team: TeamSide;
  slot: SceneSlot | null;
}

const TEAMS: TeamSide[] = ["A", "B"];
const NUMBERS = [1, 2, 3, 4, 5] as const;
const COMMENT_MAX = 1000;

const DECISION_TONE: Record<ReviewDecisionStatus, string> = {
  confirmed: "border-action text-ink",
  rejected: "border-danger/50 text-danger",
  unavailable: "border-rule text-muted",
};

/** Confirm and reject. Pressing the picked one again returns to what was saved. */
const DecisionButtons: React.FC<{
  label: string;
  value: ReviewDecisionStatus;
  confirmLabel: string;
  rejectLabel: string;
  disabled: boolean;
  onPick: (decision: Decision) => void;
}> = ({ label, value, confirmLabel, rejectLabel, disabled, onPick }) => (
  <div role="group" aria-label={label} className="flex min-w-0 flex-wrap gap-2">
    {(["confirmed", "rejected"] as const).map((decision) => (
      <button
        key={decision}
        type="button"
        aria-pressed={value === decision}
        disabled={disabled}
        onClick={() => onPick(decision)}
        className={`btn !min-h-[40px] max-w-full !whitespace-normal text-sm ${
          value !== decision
            ? ""
            : decision === "confirmed"
              ? "!border-action !bg-selected"
              : "!border-danger !text-danger"
        }`}
      >
        {decision === "confirmed" ? confirmLabel : rejectLabel}
      </button>
    ))}
  </div>
);

const SceneReviewForm: React.FC<ReviewWorkflowPanelProps & { scene: Scene }> = ({
  jobId,
  result,
  scene,
  reviews,
  onReviewSaved,
  readOnly = false,
}) => {
  const t = useT();
  const copy = t.coachWorkspace.review;
  const locale = useLocale();
  const fieldId = useId();

  // Drafts only hold what changed since the last save, so reviews that load late still show.
  const [calibrationDraft, setCalibrationDraft] = useState<Decision | null>(null);
  const [rosterDraft, setRosterDraft] = useState<Decision | null>(null);
  const [slotDrafts, setSlotDrafts] = useState<Record<string, SlotChoice>>({});
  const [eventDrafts, setEventDrafts] = useState<Record<string, Decision>>({});
  const [comment, setComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedRevision, setSavedRevision] = useState<number | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);

  const history = useMemo(() => sceneReviewsNewestFirst(reviews, scene.id), [reviews, scene.id]);
  /** The server judges a scene by its newest review, so earlier decisions are sent along again. */
  const savedDecision = (
    key: "calibration_decision" | "roster_decision"
  ): ReviewDecisionStatus =>
    history.find((review) => review[key] !== "unavailable")?.[key] ?? "unavailable";

  const calibrationStatus =
    scene.calibration_status ?? result.pipeline_meta?.calibration_status ?? "not_available";
  const calibration: ReviewDecisionStatus =
    calibrationStatus === "not_available"
      ? "unavailable"
      : calibrationDraft ?? savedDecision("calibration_decision");

  const candidates = scene.original_candidates ?? [];
  const hasCandidates = candidates.length > 0;
  const roster: ReviewDecisionStatus = hasCandidates
    ? rosterDraft ?? savedDecision("roster_decision")
    : "unavailable";

  const rows = useMemo(
    () =>
      resolveScenePlayers(result, scene, reviews).map(({ player, sceneSlot, team }) => ({
        player,
        choice: slotDrafts[player.id] ?? { team, slot: sceneSlot as SceneSlot | null },
      })),
    [result, scene, reviews, slotDrafts]
  );
  const assignments = rows.flatMap(({ player, choice }): RosterAssignment[] =>
    choice.slot
      ? [{ player_id: player.id, scene_slot: choice.slot, team: choice.team, role: player.role }]
      : []
  );
  const slots = assignments.map((a) => a.scene_slot);
  const duplicates = [...new Set(slots.filter((slot, i) => slots.indexOf(slot) !== i))].sort();

  const events = useMemo(() => {
    const items = buildTimelineEvents({ ...result, scenes: [scene] }, reviews).filter((item) =>
      isTacticalKind(item.kind)
    );
    return (scene.tactical_events ?? []).flatMap((event) => {
      const item = items.find(({ id }) => id === `event:${scene.id}:${event.id}`);
      return item ? [{ event, item }] : [];
    });
  }, [result, scene, reviews]);
  const eventDecisions = Object.entries(eventDrafts).map(
    ([event_id, decision]): TacticalEventDecision => ({ event_id, decision })
  );

  let rosterProblem: string | null = null;
  if (hasCandidates) {
    if (Object.keys(slotDrafts).length > 0 && rosterDraft === null) rosterProblem = copy.decideRoster;
    else if (roster === "confirmed" && assignments.length === 0) rosterProblem = copy.noAssignments;
  }
  const duplicateBlocks = hasCandidates && roster !== "rejected" && duplicates.length > 0;
  const nothingDecided =
    calibration === "unavailable" && roster === "unavailable" && eventDecisions.length === 0;
  const locked = readOnly || saving;
  const blocksSave =
    rosterProblem !== null || (duplicateBlocks && roster === "confirmed");
  const canSave = !locked && !nothingDecided && !blocksSave;

  const edit = (apply: () => void) => {
    setSavedRevision(null);
    setError(null);
    apply();
  };
  const toggled = (decision: Decision) => (previous: Decision | null) =>
    previous === decision ? null : decision;

  const chooseSlot = (playerId: string, choice: SlotChoice) =>
    edit(() => {
      setSlotDrafts((prev) => ({ ...prev, [playerId]: choice }));
      // A decision covers the assignments it was made on.
      setRosterDraft(null);
    });

  const pickEvent = (eventId: string, decision: Decision) =>
    edit(() =>
      setEventDrafts(({ [eventId]: previous, ...rest }) =>
        previous === decision ? rest : { ...rest, [eventId]: decision }
      )
    );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    const input: SceneReviewInput = {
      scene_id: scene.id,
      calibration_decision: calibration,
      roster_decision: roster,
      roster_assignments: roster === "confirmed" ? assignments : [],
      tactical_event_decisions: eventDecisions,
      comment: comment.trim() || null,
    };
    setSaving(true);
    setError(null);
    setSavedRevision(null);
    try {
      const record = await api.createReview(jobId, input);
      setCalibrationDraft(null);
      setRosterDraft(null);
      setSlotDrafts({});
      setEventDrafts({});
      setComment("");
      setSavedRevision(record.revision);
      onReviewSaved(record);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? { code: err.code, message: err.message }
          : { code: "", message: "" }
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <p className="break-words text-xs font-medium text-ink">
        {serverText(scene.title, locale)} ·{" "}
        <span className="tabular-nums">
          {formatMs(scene.start_ms)} – {formatMs(scene.end_ms)}
        </span>
      </p>
      {readOnly && <p className="text-xs text-warn">{copy.readOnly}</p>}

      <form onSubmit={handleSubmit} className="flex min-w-0 flex-col gap-5">
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-sm font-semibold text-ink">{copy.calibrationTitle}</h3>
          <p className="text-xs text-muted">
            {calibrationStatus === "not_available"
              ? copy.calibrationMissing
              : copy.calibrationStatus[calibrationStatus]}
          </p>
          <DecisionButtons
            label={copy.calibrationTitle}
            value={calibration}
            confirmLabel={copy.calibrationConfirm}
            rejectLabel={copy.calibrationReject}
            disabled={locked || calibrationStatus === "not_available"}
            onPick={(decision) => edit(() => setCalibrationDraft(toggled(decision)))}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-sm font-semibold text-ink">{copy.rosterTitle}</h3>
          <p className="text-xs text-muted">{copy.rosterScope}</p>
          {!hasCandidates ? (
            <p className="rounded border border-rule bg-ground px-3 py-2 text-xs text-muted">
              {copy.rosterMissing}
            </p>
          ) : (
            <>
              <details className="min-w-0 rounded border border-rule px-3 py-2 text-xs text-muted">
                <summary className="cursor-pointer font-medium text-ink">
                  {copy.candidates(candidates.length)}
                </summary>
                <ul className="mt-2 flex flex-col gap-1">
                  {candidates.map((candidate) => {
                    const team = candidate.suggested_team ?? "unknown";
                    return (
                      <li key={candidate.candidate_id} className="break-all">
                        {candidate.source_track_id ?? candidate.candidate_id} ·{" "}
                        {candidate.suggested_slot ??
                          (team === "unknown" ? copy.candidateUnknown : copy.team(team))}
                        {typeof candidate.confidence === "number" &&
                          ` · ${t.coachWorkspace.timeline.confidence(
                            String(Math.round(candidate.confidence * 100))
                          )}`}
                      </li>
                    );
                  })}
                </ul>
              </details>

              <ul className="flex min-w-0 flex-col gap-2">
                {rows.map(({ player, choice: { team, slot } }) => {
                  const name = playerLabel(player.label, locale);
                  const clashes = slot !== null && duplicates.includes(slot);
                  return (
                    <li
                      key={player.id}
                      className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2"
                    >
                      <span className="min-w-0 break-words text-sm text-ink">{name}</span>
                      <select
                        className="field"
                        aria-label={copy.teamOf(name)}
                        value={team}
                        disabled={locked}
                        onChange={(e) => {
                          const next = e.target.value as TeamSide;
                          const number = slot?.[1];
                          chooseSlot(player.id, {
                            team: next,
                            slot: number ? (`${next}${number}` as SceneSlot) : null,
                          });
                        }}
                      >
                        {TEAMS.map((side) => (
                          <option key={side} value={side}>
                            {copy.team(side)}
                          </option>
                        ))}
                      </select>
                      <select
                        className={`field ${clashes ? "!border-danger" : ""}`}
                        aria-label={copy.slotOf(name)}
                        aria-invalid={clashes || undefined}
                        aria-describedby={clashes ? `${fieldId}-duplicates` : undefined}
                        value={slot ?? ""}
                        disabled={locked}
                        onChange={(e) =>
                          chooseSlot(player.id, {
                            team,
                            slot: (e.target.value || null) as SceneSlot | null,
                          })
                        }
                      >
                        <option value="">{copy.noSlot}</option>
                        {NUMBERS.map((n) => (
                          <option key={n} value={`${team}${n}`}>{`${team}${n}`}</option>
                        ))}
                      </select>
                    </li>
                  );
                })}
              </ul>

              {duplicateBlocks && (
                <p id={`${fieldId}-duplicates`} role="alert" className="text-xs text-danger">
                  {copy.duplicateSlots(duplicates.join(", "))}
                </p>
              )}
              <DecisionButtons
                label={copy.rosterTitle}
                value={roster}
                confirmLabel={copy.rosterConfirm}
                rejectLabel={copy.rosterReject}
                disabled={locked}
                onPick={(decision) => edit(() => setRosterDraft(toggled(decision)))}
              />
              {rosterProblem && (
                <p role="status" className="text-xs text-warn">
                  {rosterProblem}
                </p>
              )}
            </>
          )}
        </div>

        {events.length > 0 && (
          <div className="flex min-w-0 flex-col gap-2">
            <h3 className="text-sm font-semibold text-ink">{copy.eventsTitle}</h3>
            <p className="text-xs text-muted">{t.coachWorkspace.timeline.candidateNotice}</p>
            <ul className="flex min-w-0 flex-col gap-3">
              {events.map(({ event, item }) => {
                const kind = t.coachWorkspace.timeline.kind[event.event_type];
                const saved =
                  item.reviewStatus === "confirmed" || item.reviewStatus === "rejected"
                    ? item.reviewStatus
                    : "unavailable";
                return (
                  <li key={event.id} className="flex min-w-0 flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink">
                      <span className="font-medium">{kind}</span>
                      <span className="tabular-nums text-muted">{formatMs(event.t_ms)}</span>
                      <ReviewStatusBadge status={item.reviewStatus} />
                    </div>
                    <p className="break-words text-xs text-muted">
                      {eventSourceLabel(event.source, t)}
                    </p>
                    <DecisionButtons
                      label={`${kind} ${formatMs(event.t_ms)}`}
                      value={eventDrafts[event.id] ?? saved}
                      confirmLabel={copy.confirm}
                      rejectLabel={copy.reject}
                      disabled={locked}
                      onPick={(decision) => pickEvent(event.id, decision)}
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <div className="flex min-w-0 flex-col gap-2">
          <label htmlFor={`${fieldId}-comment`} className="text-sm font-semibold text-ink">
            {copy.commentLabel}
          </label>
          <textarea
            id={`${fieldId}-comment`}
            className="field resize-y"
            rows={2}
            maxLength={COMMENT_MAX}
            value={comment}
            disabled={locked}
            placeholder={copy.commentPlaceholder}
            onChange={(e) => edit(() => setComment(e.target.value))}
          />
          {error && (
            <p role="alert" className="text-xs text-danger">
              {error.message ? errorText(error.code, error.message, locale) : copy.saveFailed}
            </p>
          )}
          <p role="status" className="text-xs text-muted empty:hidden">
            {savedRevision !== null && copy.saved(savedRevision)}
          </p>
          <button
            type="submit"
            disabled={!canSave}
            className="btn btn-primary max-w-full self-end !whitespace-normal text-sm"
          >
            {saving && <Loader2 className="h-4 w-4 flex-none animate-spin" aria-hidden="true" />}
            {saving ? copy.saving : copy.save}
          </button>
        </div>
      </form>

      <div className="flex min-w-0 flex-col gap-2 border-t border-rule pt-4">
        <h3 className="text-sm font-semibold text-ink">{copy.historyTitle}</h3>
        {history.length === 0 ? (
          <p className="text-xs text-muted">{copy.historyEmpty}</p>
        ) : (
          <ol className="flex min-w-0 flex-col divide-y divide-rule">
            {history.map((review) => (
              <li key={review.id} className="flex min-w-0 flex-col gap-1.5 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
                  <span className="font-semibold text-ink">{copy.revision(review.revision)}</span>
                  <time dateTime={review.reviewed_at} className="tabular-nums text-muted">
                    {new Date(review.reviewed_at).toLocaleString(locale)}
                  </time>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    {
                      decision: review.calibration_decision,
                      label: copy.calibrationBadge(copy.decision[review.calibration_decision]),
                    },
                    {
                      decision: review.roster_decision,
                      label: copy.rosterBadge(copy.decision[review.roster_decision]),
                    },
                  ].map(({ decision, label }) => (
                    <span
                      key={label}
                      className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${DECISION_TONE[decision]}`}
                    >
                      {label}
                    </span>
                  ))}
                  {review.tactical_event_decisions.length > 0 && (
                    <span className="rounded border border-rule px-1.5 py-0.5 text-[11px] font-semibold text-muted">
                      {copy.eventsBadge(review.tactical_event_decisions.length)}
                    </span>
                  )}
                </div>
                {review.comment && (
                  <p className="whitespace-pre-wrap break-words text-sm text-ink">{review.comment}</p>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
    </>
  );
};

/** A coach's decisions about one scene. They are stored next to the result, never in it. */
export const ReviewWorkflowPanel: React.FC<ReviewWorkflowPanelProps> = (props) => {
  const copy = useT().coachWorkspace.review;
  const { jobId, scene } = props;
  return (
    <section className="flex min-w-0 flex-col gap-4 rounded border border-rule bg-surface p-4">
      <h2 className="subheading flex items-center gap-1.5 text-sm text-ink">
        <ClipboardCheck className="h-4 w-4 flex-none text-muted" aria-hidden="true" />
        <span>{copy.title}</span>
      </h2>
      <p className="rounded border border-rule bg-ground px-3 py-2 text-xs text-muted">
        {copy.preserved}
      </p>
      {scene ? (
        // Unsaved choices belong to one scene, so another scene starts a new form.
        <SceneReviewForm key={`${jobId}:${scene.id}`} {...props} scene={scene} />
      ) : (
        <p className="py-4 text-center text-xs text-muted">{copy.selectScene}</p>
      )}
    </section>
  );
};
