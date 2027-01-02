import React, { useMemo } from "react";
import { ArrowLeftRight, Pin, X } from "lucide-react";
import { useLocale, useT } from "../i18n";
import {
  compareObservedMoments,
  flattenMetrics,
  isSceneMeasurable,
  scenePlayers,
  type MomentMetricDeltas,
  type ObservedFrameSpacing,
  type PinnedMoment,
} from "../lib/coachMetrics";
import { landscape } from "../lib/court";
import { serverText } from "../lib/serverCopy";
import { formatMs } from "../lib/sync";
import { hasVerifiedBall, toCm } from "../lib/whatif";
import type { Player, Result, Scene } from "../types/api";
import { Attacker, CourtFloor, NumberedDefender, tokenLabel } from "./Court";

export interface MomentComparisonPanelProps {
  result: Result;
  activeScene: Scene | null;
  currentMs: number;
  momentA: PinnedMoment | null;
  momentB: PinnedMoment | null;
  onPinA: () => void;
  onPinB: () => void;
  onSwap: () => void;
  onClear: () => void;
  onSeekMoment: (sceneId: string, tMs: number) => void;
}

const METRIC_KEYS: (keyof MomentMetricDeltas)[] = [
  "attackWidthM",
  "defenseWidthM",
  "attackLengthM",
  "defenseLengthM",
  "attackAreaM2",
  "defenseAreaM2",
  "attackMeanTeammateM",
  "defenseMeanTeammateM",
  "attackMeanNearestM",
  "defenseMeanNearestM",
];

const signed = (value: number, digits: number): string => {
  const text = Math.abs(value).toFixed(digits);
  if (Number(text) === 0) return text;
  return `${value > 0 ? "+" : "−"}${text}`;
};

/** Court tokens in centimeters, larger than on the main stage because this court is small. */
const MiniCourt: React.FC<{
  players: Player[];
  moment: PinnedMoment;
  showBall: boolean;
  name: string;
}> = ({ players, moment, showBall, name }) => {
  const copy = useT().coachWorkspace.compare;
  const frame = moment.hasObservation ? moment.frame : null;
  const byId = new Map(players.map((p) => [p.id, p]));
  const tokens = (frame?.positions ?? []).flatMap(({ player_id, xy_m }) => {
    const player = byId.get(player_id);
    return player && xy_m ? [{ player, at: landscape(xy_m) }] : [];
  });
  const ball = showBall && frame?.ball_xy_m ? landscape(frame.ball_xy_m) : null;

  return (
    <>
      <svg
        viewBox="0 0 2800 1500"
        className="block h-auto w-full rounded"
        role="img"
        aria-label={copy.courtAria(name, tokens.length)}
      >
        <CourtFloor stroke={6} />
        {tokens.map(({ player, at: [x, y] }) => (
          <g key={player.id} transform={`translate(${x} ${y})`}>
            {player.role === "attack" ? (
              <Attacker r={72} label={tokenLabel(player.label)} />
            ) : (
              <>
                <NumberedDefender a={40} b={66} armStroke={19} discR={58} />
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={70}
                  fontWeight={650}
                  fill="var(--color-chalk)"
                >
                  {tokenLabel(player.label)}
                </text>
              </>
            )}
          </g>
        ))}
        {ball && (
          <circle
            cx={ball[0]}
            cy={ball[1]}
            r={34}
            fill="var(--color-ball)"
            stroke="var(--color-chalk)"
            strokeWidth={8}
          />
        )}
      </svg>
      <p className="text-xs text-muted">
        {tokens.length > 0 ? copy.observedCount(tokens.length) : copy.noObservation}
      </p>
    </>
  );
};

export const MomentComparisonPanel: React.FC<MomentComparisonPanelProps> = ({
  result,
  activeScene,
  currentMs,
  momentA,
  momentB,
  onPinA,
  onPinB,
  onSwap,
  onClear,
  onSeekMoment,
}) => {
  const t = useT();
  const copy = t.coachWorkspace.compare;
  const locale = useLocale();

  const { playersA, playersB, comparison } = useMemo(() => {
    const sceneOf = (m: PinnedMoment | null) => result.scenes.find((s) => s.id === m?.sceneId);
    const measurable = (m: PinnedMoment | null): PinnedMoment | null =>
      m && { ...m, hasObservation: m.hasObservation && isSceneMeasurable(result, sceneOf(m)) };
    const playersA = scenePlayers(result, sceneOf(momentA));
    const playersB = scenePlayers(result, sceneOf(momentB));
    return {
      playersA,
      playersB,
      comparison: compareObservedMoments(playersA, measurable(momentA), measurable(momentB), playersB),
    };
  }, [result, momentA, momentB]);

  const { metricsA, metricsB, deltas, timeDeltaMs, unavailableReason } = comparison;
  const valuesA = metricsA && flattenMetrics(metricsA);
  const valuesB = metricsB && flattenMetrics(metricsB);
  const cell = (value: number | undefined) =>
    value === undefined ? "–" : (toCm(value) / 100).toFixed(2);
  /** From the rounded values, so the three numbers in a row add up. */
  const deltaCell = (key: keyof MomentMetricDeltas) =>
    deltas && valuesA && valuesB ? signed((toCm(valuesB[key]) - toCm(valuesA[key])) / 100, 2) : "–";

  const pinned = momentA !== null || momentB !== null;
  const sides: {
    name: string;
    moment: PinnedMoment | null;
    players: Player[];
    metrics: ObservedFrameSpacing | null;
  }[] = [
    { name: copy.momentA, moment: momentA, players: playersA, metrics: metricsA },
    { name: copy.momentB, moment: momentB, players: playersB, metrics: metricsB },
  ];
  const button = "btn !min-h-[40px] max-w-full !whitespace-normal text-sm";

  return (
    <section className="flex min-w-0 flex-col gap-3 rounded border border-rule bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="subheading text-sm text-ink">{copy.title}</h2>
        <span className="text-xs tabular-nums text-muted">{copy.current(formatMs(currentMs))}</span>
      </div>

      <div className="flex min-w-0 flex-wrap gap-2">
        <button type="button" className={button} onClick={onPinA} disabled={!activeScene}>
          <Pin className="h-4 w-4 flex-none" aria-hidden="true" />
          {copy.pinA}
        </button>
        <button type="button" className={button} onClick={onPinB} disabled={!activeScene}>
          <Pin className="h-4 w-4 flex-none" aria-hidden="true" />
          {copy.pinB}
        </button>
        {pinned && (
          <>
            <button type="button" className={button} onClick={onSwap}>
              <ArrowLeftRight className="h-4 w-4 flex-none" aria-hidden="true" />
              {copy.swap}
            </button>
            <button type="button" className={button} onClick={onClear}>
              <X className="h-4 w-4 flex-none" aria-hidden="true" />
              {copy.clear}
            </button>
          </>
        )}
      </div>

      {!pinned ? (
        <p className="py-4 text-center text-xs text-muted">{copy.empty}</p>
      ) : (
        <>
          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            {sides.map(({ name, moment, players, metrics }) => (
              <div key={name} className="flex min-w-0 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h3 className="text-sm font-semibold text-ink">{name}</h3>
                  {moment && (
                    <button
                      type="button"
                      onClick={() => onSeekMoment(moment.sceneId, moment.tMs)}
                      aria-label={copy.jumpAria(name, formatMs(moment.tMs))}
                      className="inline-flex min-h-[36px] items-center px-1 text-sm font-semibold tabular-nums text-action underline underline-offset-2"
                    >
                      {formatMs(moment.tMs)}
                    </button>
                  )}
                  {moment && !metrics && (
                    <span className="rounded border border-warn/50 px-1.5 py-0.5 text-[11px] font-semibold text-warn">
                      {copy.noMetrics}
                    </span>
                  )}
                </div>
                {moment ? (
                  <>
                    <p className="break-words text-xs text-muted">
                      {serverText(moment.sceneTitle, locale)}
                    </p>
                    <MiniCourt
                      players={players}
                      moment={moment}
                      showBall={hasVerifiedBall(result)}
                      name={name}
                    />
                  </>
                ) : (
                  <p className="flex min-h-24 flex-1 items-center justify-center rounded border border-dashed border-rule p-3 text-center text-xs text-muted">
                    {copy.notPinned}
                  </p>
                )}
              </div>
            ))}
          </div>

          {timeDeltaMs !== null && (
            <p className="text-xs tabular-nums text-muted">
              {copy.timeDelta(signed(timeDeltaMs / 1000, 1))}
            </p>
          )}
          {unavailableReason && (
            <p
              className={`rounded border px-3 py-2 text-xs ${
                unavailableReason === "not_pinned"
                  ? "border-rule text-muted"
                  : "border-warn/50 text-warn"
              }`}
            >
              {copy.reason[unavailableReason]}
            </p>
          )}

          <table
            aria-label={copy.tableAria}
            className="w-full table-fixed border-collapse text-xs text-ink sm:text-sm"
          >
            <thead>
              <tr className="border-b border-rule align-bottom text-muted">
                <th scope="col" className="w-[40%] py-1.5 pr-2 text-left font-medium">
                  {copy.metricHeader}
                </th>
                {[copy.momentA, copy.momentB, copy.deltaHeader].map((header) => (
                  <th key={header} scope="col" className="break-words py-1.5 pl-1 text-right font-medium">
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {METRIC_KEYS.map((key) => (
                <tr key={key} className="border-b border-rule last:border-b-0">
                  <th scope="row" className="break-words py-1.5 pr-2 text-left font-normal">
                    {copy.metric[key]}
                  </th>
                  <td className="py-1.5 pl-1 text-right tabular-nums">{cell(valuesA?.[key])}</td>
                  <td className="py-1.5 pl-1 text-right tabular-nums">{cell(valuesB?.[key])}</td>
                  <td className="py-1.5 pl-1 text-right font-semibold tabular-nums">
                    {deltaCell(key)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {momentA && momentB && momentA.sceneId !== momentB.sceneId && (
            <p className="text-xs text-muted">{copy.crossScene}</p>
          )}
        </>
      )}
    </section>
  );
};
