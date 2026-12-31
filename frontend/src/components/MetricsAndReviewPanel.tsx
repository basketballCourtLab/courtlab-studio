import React, { useMemo } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import {
  computeMetricsDelta,
  formatMs,
  ISSUE_LABELS,
  resolveFrameAtTime,
} from "../lib/sync";
import {
  ACTION_LABELS,
  availableActions,
  computeSpacing,
  getWhatIf,
  pointsInPlayerOrder,
  type WhatIf,
  type WhatIfMode,
} from "../lib/whatif";
import type { BallStatus, DataSource, PredictionAction, Result, ReviewIssue, Scene } from "../types/api";

export interface MetricsAndReviewPanelProps {
  result: Result;
  scene: Scene | null;
  currentMs: number;
  onSelectScene: (scene: Scene) => void;
  selectedPlayerId: string | null;
  onSelectPlayer: (id: string | null) => void;
  mode?: WhatIfMode;
}

const SOURCE_LABELS: Record<DataSource, string> = {
  nba_sportvu_demo: "NBA SportVU 실측",
  user_video: "업로드 분석 · WM-09",
  synthetic: "합성 샘플",
  open_dataset_demo: "공개 데이터셋 데모",
};

const SOURCE_CAVEATS: Record<DataSource, string> = {
  nba_sportvu_demo:
    "선수와 공은 SportVU 실측 좌표입니다. 영상은 이 좌표로 만든 프리뷰이며 중계 화면이 아닙니다.",
  user_video:
    "자동 추적 결과입니다. 선수 누락과 번호 바뀜이 있을 수 있어 원본 영상과 함께 확인하세요.",
  synthetic: "기능 확인용 합성 데이터이며 실제 경기가 아닙니다.",
  open_dataset_demo: "공개 데이터셋으로 만든 데모입니다. 원본 자료와 함께 확인하세요.",
};

const BALL_STATUS_META: Record<BallStatus, { text: string; className: string }> = {
  verified: { text: "공 위치 표시", className: "text-ink" },
  unverified_hidden: { text: "WM-09 기준 미채택 · 숨김", className: "text-warn" },
  not_available: { text: "공 정보 없음", className: "text-muted" },
};

export const DataSourceBadge: React.FC<{ source: DataSource }> = ({ source }) => (
  <span className="inline-flex flex-none rounded border border-rule bg-ground px-2 py-0.5 text-xs font-medium text-ink">
    {SOURCE_LABELS[source]}
  </span>
);

/** Clip-wide data quality, across all scenes. */
const PipelineSummary: React.FC<{ result: Result }> = ({ result }) => {
  const { total, observed, review } = useMemo(() => {
    const frames = result.scenes.flatMap((s) => s.frames);
    return {
      total: frames.length,
      observed: frames.filter((f) => f.positions.some((p) => p.xy_m !== null)).length,
      review: frames.filter((f) => f.review_state === "review_required").length,
    };
  }, [result.scenes]);

  const ball = BALL_STATUS_META[result.pipeline_meta?.ball_status ?? "not_available"];

  return (
    <details open={review > 0} className="rounded border border-rule text-xs">
      <summary className="flex min-h-[40px] cursor-pointer items-center justify-between gap-2 px-3 py-1.5">
        <span className="font-semibold text-ink">데이터 상태</span>
        <span className="flex min-w-0 items-center gap-2">
          <span className={`tabular-nums ${review > 0 ? "font-medium text-warn" : "text-muted"}`}>
            검토 {total > 0 ? review : "–"}
          </span>
          <DataSourceBadge source={result.data_source} />
        </span>
      </summary>
      <div className="border-t border-rule p-3">
        <dl className="group-box text-xs">
          <div className="flex items-center justify-between gap-3 px-3 py-2">
            <dt className="text-muted">공</dt>
            <dd className={`font-medium ${ball.className}`}>{ball.text}</dd>
          </div>
          <div className="flex items-center justify-between gap-3 px-3 py-2">
            <dt className="text-muted">관측 프레임</dt>
            <dd className="font-medium tabular-nums text-ink">
              {total > 0 ? `${observed} / ${total}` : "–"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3 px-3 py-2">
            <dt className="text-muted">검토 필요 프레임</dt>
            <dd className={`font-medium tabular-nums ${review > 0 ? "text-warn" : "text-ink"}`}>
              {total > 0 ? `${review} (${Math.round((review / total) * 100)}%)` : "–"}
            </dd>
          </div>
        </dl>
        <p className="mt-2 text-xs text-muted">
          {result.pipeline_meta?.caveat || SOURCE_CAVEATS[result.data_source]}
        </p>
      </div>
    </details>
  );
};

function formatMetric(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "–";
  }
  return `${value.toFixed(2)} m`;
}

/** Always signed, except that a rounded zero is "0.00". */
function formatSigned(value: number): string {
  const text = value.toFixed(2);
  if (Number(text) === 0) return "0.00";
  return value > 0 ? `+${text}` : text;
}

function formatDelta(delta: number | null | undefined): string | null {
  if (delta === null || delta === undefined || Number.isNaN(delta)) {
    return null;
  }
  return `${formatSigned(delta)} m`;
}

/** Row of the What-if table: before, after and signed change, in meters. */
const WhatIfRow: React.FC<{ label: string; before: number; after: number }> = ({
  label,
  before,
  after,
}) => (
  <tr>
    <th scope="row" className="px-2 py-2 text-left font-normal text-muted">{label}</th>
    <td className="px-2 py-2 text-right text-ink">{before.toFixed(2)}</td>
    <td className="px-2 py-2 text-right font-semibold text-ink">{after.toFixed(2)}</td>
    <td className="px-2 py-2 text-right text-muted">{formatSigned(after - before)}</td>
  </tr>
);

/** Fixed comparison of the anchor frame with +1.0s; does not follow playback. */
const WhatIfCard: React.FC<{ whatIf: WhatIf; action: PredictionAction }> = ({ whatIf, action }) => {
  const { anchorMs, before, after } = whatIf;
  return (
    <section aria-labelledby="whatif-title">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h2 id="whatif-title" className="subheading text-sm text-ink">What-if 스페이싱 비교</h2>
        <span className="text-xs text-muted">실험용 · 단위 m</span>
      </div>
      <div className="overflow-hidden rounded border border-rule">
        <table className="w-full table-fixed text-xs tabular-nums">
          <colgroup>
            <col />
            <col className="w-[60px]" />
            <col className="w-[68px]" />
            <col className="w-[56px]" />
          </colgroup>
          <thead className="bg-ground text-muted">
            <tr>
              <th scope="col" className="px-2 py-1.5 text-left font-medium">지표</th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                기준
                <br />
                {formatMs(anchorMs)}
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                {ACTION_LABELS[action]} 가정
                <br />
                +1.0초
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">Δ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            <WhatIfRow label="공격 폭" before={before.attackWidth} after={after.attackWidth} />
            <WhatIfRow label="수비 폭" before={before.defenseWidth} after={after.defenseWidth} />
            <WhatIfRow
              label="공격수-최근접 수비수 평균 거리"
              before={before.meanNearest}
              after={after.meanNearest}
            />
          </tbody>
        </table>
        <dl className="border-t border-rule px-3 py-2 text-xs">
          <div className="flex justify-between gap-3">
            <dt className="text-muted">최대 오픈 (기준)</dt>
            <dd className="tabular-nums text-ink">
              {before.mostOpen.player.label} · {before.mostOpen.distance.toFixed(2)} m
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted">최대 오픈 (가정)</dt>
            <dd className="font-semibold tabular-nums text-ink">
              {after.mostOpen.player.label} · {after.mostOpen.distance.toFixed(2)} m
            </dd>
          </div>
        </dl>
      </div>
      <p className="mt-1.5 text-xs text-muted">
        Δ는 기준 시점 대비 변화이며, 실제 1초 뒤와의 차이가 아닙니다.
      </p>
    </section>
  );
};

export const MetricsAndReviewPanel: React.FC<MetricsAndReviewPanelProps> = ({
  result,
  scene,
  currentMs,
  onSelectScene,
  selectedPlayerId,
  onSelectPlayer,
  mode = "actual",
}) => {
  const obs = useMemo(() => resolveFrameAtTime(scene, currentMs), [scene, currentMs]);

  const delta = useMemo(() => {
    if (!scene || !obs.hasObservation || obs.frameIdx < 0) return null;
    return computeMetricsDelta(scene, obs.frameIdx);
  }, [scene, obs.hasObservation, obs.frameIdx]);

  const combinedIssues = useMemo(() => {
    const set = new Set<ReviewIssue>();
    for (const issue of scene?.issues ?? []) set.add(issue);
    for (const issue of obs.frame?.issues ?? []) set.add(issue);
    return Array.from(set);
  }, [scene?.issues, obs.frame?.issues]);

  const needsReview =
    scene?.review_state === "review_required" ||
    obs.frame?.review_state === "review_required" ||
    combinedIssues.length > 0;

  const metrics = obs.hasObservation ? obs.frame?.metrics ?? null : null;

  const spacing = useMemo(
    () =>
      obs.frame?.metrics
        ? computeSpacing(result.players, pointsInPlayerOrder(result.players, obs.frame.positions))
        : null,
    [result.players, obs.frame]
  );

  const whatIf = useMemo(
    () => (mode === "actual" ? null : getWhatIf(result, scene, mode)),
    [result, scene, mode]
  );

  const whatIfSceneIds = useMemo(
    () =>
      new Set(result.scenes.filter((s) => availableActions(result, s).length > 0).map((s) => s.id)),
    [result]
  );

  const positionByPlayerId = useMemo(() => {
    const map = new Map<string, [number, number] | null>();
    if (obs.hasObservation && obs.frame) {
      for (const pos of obs.frame.positions) {
        map.set(pos.player_id, pos.xy_m);
      }
    }
    return map;
  }, [obs.hasObservation, obs.frame]);

  const attackers = useMemo(
    () => result.players.filter((p) => p.role === "attack"),
    [result.players]
  );
  const defenders = useMemo(
    () => result.players.filter((p) => p.role === "defense"),
    [result.players]
  );

  return (
    <section className="space-y-3 rounded border border-rule bg-surface p-3">
      <PipelineSummary result={result} />

      {/* Review Status & Issues Banner */}
      {needsReview && (
        <div
          role="status"
          className="rounded border border-warn/40 bg-warn/10 px-3 py-2.5 text-xs text-warn"
        >
          <div className="mb-1 flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-4 w-4 flex-none" aria-hidden="true" />
            <span>검토 필요 항목</span>
          </div>
          {combinedIssues.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-5">
              {combinedIssues.map((issue) => {
                const info = ISSUE_LABELS[issue];
                return (
                  <li key={issue}>
                    <span className="font-medium">{info?.label ?? issue}</span>
                    {info?.detail ? ` — ${info.detail}` : ""}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p>이 장면 또는 현재 프레임은 수동 검토가 필요합니다.</p>
          )}
        </div>
      )}

      {whatIf && mode !== "actual" && <WhatIfCard whatIf={whatIf} action={mode} />}

      {/* 3 Spatial Metrics */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="subheading text-sm text-ink">
            {mode === "actual" ? "공간 지표" : "공간 지표 (관측)"}
          </h3>
          <span className="tabular-nums text-xs text-muted">
            {obs.hasObservation && obs.frame
              ? `관측 ${formatMs(obs.frame.t_ms)}`
              : "관측 없음"}
          </span>
        </div>

        <div className="group-box">
          {[
            {
              label: "공격 폭",
              value: metrics?.attack_width_m,
              deltaVal: delta?.attack_width_m,
            },
            {
              label: "수비 폭",
              value: metrics?.defense_width_m,
              deltaVal: delta?.defense_width_m,
            },
            {
              label: "공격수-최근접 수비수 평균 거리",
              value: metrics?.attack_mean_nearest_defender_m,
              deltaVal: delta?.attack_mean_nearest_defender_m,
            },
          ].map((item) => {
            const deltaText = formatDelta(item.deltaVal);
            return (
              <div
                key={item.label}
                className="flex items-baseline justify-between gap-2 px-3 py-2"
              >
                <div className="min-w-0 text-xs text-muted">{item.label}</div>
                <div className="flex flex-none items-baseline gap-2 whitespace-nowrap">
                  <span className="text-base font-semibold tabular-nums text-ink">
                    {formatMetric(item.value)}
                  </span>
                  {deltaText && (
                    <span className="tabular-nums text-xs text-muted">
                      ({deltaText})
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Openness per attacker */}
      <div>
        <h3 className="subheading mb-2 text-sm text-ink">공격수별 수비 여유 거리</h3>
        {spacing ? (
          <div className="group-box">
            {spacing.openness.map((o) => {
              const isMax = o === spacing.mostOpen;
              const isSelected = selectedPlayerId === o.player.id;
              return (
                <button
                  key={o.player.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelectPlayer(isSelected ? null : o.player.id)}
                  aria-label={`${o.player.label}, 최근접 수비수 ${o.defender.label}, ${o.distance.toFixed(2)}미터${isMax ? ", 최대 여유" : ""}`}
                  className="grid min-h-[34px] w-full grid-cols-[88px_minmax(0,1fr)_48px_54px] items-center gap-2 px-3 py-1 text-left text-xs max-sm:min-h-[44px]"
                >
                  <span className="truncate font-medium text-ink">{o.player.label}</span>
                  <span className="h-1.5 overflow-hidden rounded-full bg-selected">
                    <span
                      className="block h-full rounded-full bg-bar"
                      style={{ width: `${Math.min(100, (o.distance / 8) * 100)}%` }}
                    />
                  </span>
                  <span className="text-right tabular-nums text-ink">{o.distance.toFixed(2)} m</span>
                  <span>
                    {isMax && (
                      <span className="whitespace-nowrap rounded border border-rule bg-ground px-1 py-0.5 text-[11px] font-semibold text-ink">
                        최대 여유
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="rounded border border-rule bg-ground px-3 py-2 text-xs text-muted">
            – 간격 지표가 없는 프레임입니다.
          </p>
        )}
      </div>

      {/* Scene Selector */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="subheading text-sm text-ink">장면 선택</h2>
          <span className="tabular-nums text-xs text-muted">
            총 {result.scenes.length}개 장면
          </span>
        </div>

        {result.scenes.length === 0 ? (
          <p className="rounded border border-rule bg-ground px-3 py-2 text-xs text-muted">
            검출된 장면이 없습니다.
          </p>
        ) : (
          <div className="group-box">
            {result.scenes.map((s) => {
              const isActive = scene?.id === s.id;
              const isReview = s.review_state === "review_required";
              return (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => onSelectScene(s)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-ink">{s.title}</div>
                    <div className="tabular-nums text-xs text-muted">
                      {formatMs(s.start_ms)} – {formatMs(s.end_ms)}
                    </div>
                  </div>
                  <span className="flex flex-none items-center gap-1.5">
                    {whatIfSceneIds.has(s.id) && (
                      <span className="rounded border border-rule bg-ground px-1.5 py-0.5 text-[11px] font-medium text-muted">
                        What-if
                      </span>
                    )}
                    <span
                      className={`inline-flex flex-none items-center gap-1 rounded px-2 py-0.5 text-xs font-medium ${
                        isReview
                          ? "bg-warn/15 text-warn"
                          : "bg-selected text-ink"
                      }`}
                    >
                      {isReview ? (
                        <>
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          <span>검토 필요</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          <span>열기 가능</span>
                        </>
                      )}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Player List Chips */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="subheading text-sm text-ink">선수 선택 (이동 궤적)</h3>
          {selectedPlayerId && (
            <button
              type="button"
              onClick={() => onSelectPlayer(null)}
              className="text-xs text-muted underline hover:text-ink"
            >
              선택 해제
            </button>
          )}
        </div>

        <div className="space-y-2">
          {[
            { title: "공격", list: attackers },
            { title: "수비", list: defenders },
          ].map((group) => (
            <div key={group.title} className="flex flex-wrap items-center gap-1.5">
              <span className="w-10 text-xs font-medium text-muted">
                {group.title}
              </span>
              {group.list.map((player) => {
                const observed =
                  obs.hasObservation && positionByPlayerId.get(player.id) != null;
                const isSelected = selectedPlayerId === player.id;
                return (
                  <button
                    key={player.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() =>
                      onSelectPlayer(isSelected ? null : player.id)
                    }
                    className={`rounded border px-2 py-1 text-xs font-medium transition-colors ${
                      isSelected
                        ? "border-action bg-selected text-ink"
                        : observed
                          ? "border-rule bg-surface text-ink hover:bg-selected/60"
                          : "border-dashed border-rule bg-ground text-muted"
                    }`}
                  >
                    <span>{player.label}</span>
                    {!observed && <span className="ml-1 text-[10px]">누락</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
