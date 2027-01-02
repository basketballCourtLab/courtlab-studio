import React, { useMemo } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { List, ListItem } from "@astryxdesign/core/List";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Selector } from "@astryxdesign/core/Selector";
import { pixel, proportional, Table } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { useLocale, useT, type Locale, type TranslationDict } from "../i18n";
import {
  computeObservedTeamMetrics,
  isSceneMeasurable,
  resolveScenePlayers,
  type ObservedFrameSpacing,
  type ResolvedScenePlayer,
} from "../lib/coachMetrics";
import { formatPct } from "../lib/jobBadges";
import { playerLabel, serverText } from "../lib/serverCopy";
import {
  computeMetricsDelta,
  formatMs,
  resolveFrameAtTime,
} from "../lib/sync";
import {
  availableActions,
  computeSpacing,
  formatM,
  getActualAfter,
  getWhatIf,
  playerStatus,
  pointsInPlayerOrder,
  toCm,
  type WhatIf,
  type WhatIfMode,
} from "../lib/whatif";
import { SpaceBadge } from "./WhatIfComparisonStrip";
import type { Player, PredictionAction, Result, ReviewIssue, Scene, SceneReviewRecord } from "../types/api";

export interface MetricsAndReviewPanelProps {
  result: Result;
  scene: Scene | null;
  currentMs: number;
  onSelectScene: (scene: Scene) => void;
  selectedPlayerId: string | null;
  onSelectPlayer: (id: string | null) => void;
  mode?: WhatIfMode;
  reviews?: SceneReviewRecord[];
}

const NO_REVIEWS: SceneReviewRecord[] = [];

/** Openness bars are full at this distance. */
const OPEN_FULL_M = 8;

const PanelSection: React.FC<{
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, aside, children }) => (
  <VStack as="section" gap={2}>
    <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
      <Heading level={2} className="!text-base">
        {title}
      </Heading>
      {aside && (
        <Text type="supporting" hasTabularNumbers>
          {aside}
        </Text>
      )}
    </HStack>
    {children}
  </VStack>
);

/** Clip-wide data quality, across all scenes. */
const PipelineSummary: React.FC<{ result: Result }> = ({ result }) => {
  const t = useT();
  const locale = useLocale();
  const { total, observed, review } = useMemo(() => {
    const frames = result.scenes.flatMap((s) => s.frames);
    return {
      total: frames.length,
      observed: frames.filter((f) => f.positions.some((p) => p.xy_m !== null)).length,
      review: frames.filter((f) => f.review_state === "review_required").length,
    };
  }, [result.scenes]);

  const meta = result.pipeline_meta;
  const ball = t.ball[meta?.ball_status ?? "not_available"];
  const coverage = (pct: number | null | undefined) => (pct == null ? "–" : `${formatPct(pct)}%`);

  return (
    <Collapsible
      defaultIsOpen={review > 0}
      trigger={<Text weight="semibold">{t.metrics.dataStatus}</Text>}
    >
      <VStack gap={3} paddingBlockStart={2}>
        <MetadataList>
          <MetadataListItem label={t.metrics.sourceLabel}>{t.source[result.data_source].label}</MetadataListItem>
          <MetadataListItem label={t.metrics.ballLabel}>{ball}</MetadataListItem>
          <MetadataListItem label={t.metrics.observedFrames}>
            {total > 0 ? `${observed} / ${total}` : "–"}
          </MetadataListItem>
          <MetadataListItem label={t.metrics.needsReview}>
            {total > 0 ? `${review} (${Math.round((review / total) * 100)}%)` : "–"}
          </MetadataListItem>
          {meta?.model_version && (
            <MetadataListItem label={t.metrics.modelVersion}>{meta.model_version}</MetadataListItem>
          )}
          {meta?.worker_mode && (
            <MetadataListItem label={t.metrics.workerMode}>
              {meta.worker_mode === "mock" ? (
                <Badge variant="warning" label={t.metrics.workerMock} />
              ) : (
                t.metrics.workerCommand
              )}
            </MetadataListItem>
          )}
          <MetadataListItem label={t.metrics.calibrationLabel}>
            {t.metrics.calibration[meta?.calibration_status ?? "not_available"]}
          </MetadataListItem>
          <MetadataListItem label={t.metrics.rosterLabel}>
            {t.metrics.roster[meta?.roster_review_status ?? "not_available"]}
          </MetadataListItem>
          <MetadataListItem label={t.metrics.processedCoverage}>
            {coverage(meta?.processed_coverage_pct)}
          </MetadataListItem>
          <MetadataListItem label={t.metrics.validCoverage}>
            {coverage(meta?.valid_10player_coverage_pct)}
          </MetadataListItem>
          <MetadataListItem label={t.metrics.tacticsLabel}>
            {meta?.wm18_tactics_enabled
              ? [t.metrics.tacticsOn, meta.wm18_tactics_version].filter(Boolean).join(" · ")
              : t.metrics.tacticsOff}
          </MetadataListItem>
        </MetadataList>
        <Text type="supporting" as="p">
          {result.pipeline_meta?.caveat
            ? serverText(result.pipeline_meta.caveat, locale)
            : t.source[result.data_source].caveat}
        </Text>
      </VStack>
    </Collapsible>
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

interface ComparisonRow extends Record<string, unknown> {
  label: string;
  before: number;
  /** Null when the real +1.0s frame is missing or has no metrics. */
  actual: number | null;
  after: number;
}

/** Same rounding as formatM; the unit is in the table header. */
const formatCell = (m: number | null): string => (m === null ? "–" : (toCm(m) / 100).toFixed(2));

const comparisonColumns = (action: PredictionAction, t: TranslationDict, locale: Locale) => [
  {
    key: "label",
    header: t.metrics.unitM,
    width: proportional(1, { minWidth: 80 }),
    renderCell: (row: ComparisonRow) => (
      <Text className={locale === "ko" ? "[word-break:keep-all]" : undefined}>{row.label}</Text>
    ),
  },
  {
    key: "before",
    header: t.metrics.colBefore,
    width: pixel(56),
    align: "end" as const,
    renderCell: (row: ComparisonRow) => (
      <Text hasTabularNumbers color="secondary">
        {formatCell(row.before)}
      </Text>
    ),
  },
  {
    key: "actual",
    header: t.metrics.colActual,
    width: pixel(72),
    align: "end" as const,
    renderCell: (row: ComparisonRow) => (
      <Text hasTabularNumbers>{formatCell(row.actual)}</Text>
    ),
  },
  {
    key: "after",
    header: t.metrics.colAfter[action],
    width: pixel(92),
    align: "end" as const,
    renderCell: (row: ComparisonRow) => (
      <Text hasTabularNumbers weight="semibold">
        {formatCell(row.after)}
      </Text>
    ),
  },
];

/** The anchor frame, the real +1.0s and the assumed +1.0s; does not follow playback. */
const WhatIfComparison: React.FC<{ result: Result; whatIf: WhatIf; action: PredictionAction }> = ({
  result,
  whatIf,
  action,
}) => {
  const t = useT();
  const locale = useLocale();
  const { anchorMs, before, after } = whatIf;
  const actual = useMemo(
    () => getActualAfter(result, anchorMs)?.spacing ?? null,
    [result, anchorMs]
  );
  const columns = useMemo(() => comparisonColumns(action, t, locale), [action, t, locale]);
  const row = (label: string, key: "attackWidth" | "defenseWidth" | "meanNearest"): ComparisonRow => ({
    label,
    before: before[key],
    actual: actual?.[key] ?? null,
    after: after[key],
  });
  return (
    <PanelSection title={t.metrics.whatIfTitle} aside={t.metrics.whatIfAside(formatMs(anchorMs))}>
      <Table<ComparisonRow>
        data={[
          row(t.metrics.attackWidth, "attackWidth"),
          row(t.metrics.defenseWidth, "defenseWidth"),
          row(t.metrics.meanSpace, "meanNearest"),
        ]}
        columns={columns}
        idKey="label"
        density="compact"
        aria-label={t.metrics.whatIfAria}
      />
    </PanelSection>
  );
};

const SelectedPlayerCard: React.FC<{
  selected: ResolvedScenePlayer;
  /** Null when the player was not observed in the current frame. */
  xy: [number, number] | null;
  spacing: ObservedFrameSpacing | null;
}> = ({ selected: { player, sceneSlot, team, isReviewed }, xy, spacing }) => {
  const t = useT();
  const locale = useLocale();
  const role = player.role === "attack" ? t.metrics.offenseSection : t.metrics.defenseSection;
  const nearest = spacing?.playerNearestOpponentM[player.id];
  return (
    <section
      className="flex min-w-0 flex-col gap-2 rounded border border-action/40 bg-surface p-3"
      data-testid="selected-player"
    >
      <Heading level={2} className="!text-base">
        {t.metrics.selectedTitle}: {playerLabel(player.label, locale)}
      </Heading>
      <MetadataList>
        <MetadataListItem label={t.metrics.selectedSlot}>
          {sceneSlot
            ? [sceneSlot, isReviewed && t.metrics.slotReviewed].filter(Boolean).join(" · ")
            : "–"}
        </MetadataListItem>
        <MetadataListItem label={t.metrics.selectedTeam}>
          {t.coachWorkspace.review.team(team)} · {role}
        </MetadataListItem>
        <MetadataListItem label={t.metrics.selectedPosition}>
          {xy ? `(${xy[0].toFixed(2)}, ${xy[1].toFixed(2)}) m` : t.metrics.notObserved}
        </MetadataListItem>
        <MetadataListItem label={t.metrics.selectedNearest}>{formatMetric(nearest)}</MetadataListItem>
      </MetadataList>
      {xy && <p className="text-xs text-muted">{t.metrics.trailHint}</p>}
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
  reviews = NO_REVIEWS,
}) => {
  const t = useT();
  const locale = useLocale();
  const obs = useMemo(() => resolveFrameAtTime(scene, currentMs), [scene, currentMs]);

  const resolved = useMemo(
    () => resolveScenePlayers(result, scene, reviews),
    [result, scene, reviews]
  );
  const players = useMemo(() => resolved.map((r) => r.player), [resolved]);
  const slotById = useMemo(
    () => new Map(resolved.map((r) => [r.player.id, r.sceneSlot])),
    [resolved]
  );
  const hasSlots = resolved.some((r) => r.sceneSlot !== null);
  const nameOf = (player: Player): string => {
    const slot = slotById.get(player.id);
    const label = playerLabel(player.label, locale);
    return slot ? `${slot} · ${label}` : label;
  };

  const observedSpacing = useMemo(
    () =>
      obs.hasObservation && isSceneMeasurable(result, scene)
        ? computeObservedTeamMetrics(players, obs.frame)
        : null,
    [result, scene, players, obs]
  );

  /** The scene without the metrics of invalid frames, so a change is never measured from one. */
  const validScene = useMemo(
    () =>
      scene && isSceneMeasurable(result, scene)
        ? {
            ...scene,
            frames: scene.frames.map((frame) =>
              computeObservedTeamMetrics(players, frame) ? frame : { ...frame, metrics: null }
            ),
          }
        : null,
    [result, scene, players]
  );
  const delta = useMemo(
    () => (observedSpacing ? computeMetricsDelta(validScene, obs.frameIdx) : null),
    [observedSpacing, validScene, obs.frameIdx]
  );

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

  const metrics = observedSpacing ? obs.frame?.metrics ?? null : null;

  const spacing = useMemo(
    () =>
      observedSpacing && obs.frame
        ? computeSpacing(players, pointsInPlayerOrder(players, obs.frame.positions))
        : null,
    [observedSpacing, players, obs.frame]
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

  const attackers = players.filter((p) => p.role === "attack");
  const defenders = players.filter((p) => p.role === "defense");

  const selected = resolved.find((r) => r.player.id === selectedPlayerId);
  // "missing" means somebody is missing; the players that were seen still have positions.
  const selectedXy =
    selected && obs.frame?.observation_status !== "estimated"
      ? positionByPlayerId.get(selected.player.id) ?? null
      : null;

  const formatArea = (m2: number) => `${(toCm(m2) / 100).toFixed(2)} m²`;
  const teamGeometry: [string, string | null][] = [
    [t.metrics.attackLength, observedSpacing && formatM(observedSpacing.attack.lengthM)],
    [t.metrics.defenseLength, observedSpacing && formatM(observedSpacing.defense.lengthM)],
    [t.metrics.attackArea, observedSpacing && formatArea(observedSpacing.attack.areaM2)],
    [t.metrics.defenseArea, observedSpacing && formatArea(observedSpacing.defense.areaM2)],
    [t.metrics.attackTeammate, observedSpacing && formatM(observedSpacing.attack.meanTeammateM)],
    [t.metrics.defenseTeammate, observedSpacing && formatM(observedSpacing.defense.meanTeammateM)],
    [
      t.metrics.defenseNearest,
      observedSpacing && formatM(observedSpacing.defense.meanNearestOpponentM),
    ],
  ];

  const playerOption = (player: Player) => ({
    value: player.id,
    label: positionByPlayerId.get(player.id)
      ? nameOf(player)
      : t.metrics.missingOption(nameOf(player)),
  });

  return (
    <VStack gap={6} className="min-w-0">
      {needsReview && (
        <Banner
          status="warning"
          title={t.metrics.reviewBannerTitle}
          description={
            combinedIssues.length > 0
              ? combinedIssues
                  .map((issue) => {
                    const info = t.issue[issue];
                    return info?.detail ? `${info.label}: ${info.detail}` : info?.label ?? issue;
                  })
                  .join(" ")
              : t.metrics.reviewBannerFallback
          }
        />
      )}

      {whatIf && mode !== "actual" && (
        <WhatIfComparison result={result} whatIf={whatIf} action={mode} />
      )}

      <PanelSection
        title={t.metrics.opennessTitle}
        aside={obs.hasObservation && obs.frame ? formatMs(obs.frame.t_ms) : t.metrics.noObs}
      >
        {spacing ? (
          <>
            <List density="compact" edge="flush">
              {spacing.openness.map((o) => {
                const isSelected = selectedPlayerId === o.player.id;
                return (
                  <ListItem
                    key={o.player.id}
                    isSelected={isSelected}
                    onClick={() => onSelectPlayer(isSelected ? null : o.player.id)}
                    label={
                      <HStack hAlign="between" vAlign="center" gap={2}>
                        <Text maxLines={1} className="min-w-0">
                          {nameOf(o.player)}
                        </Text>
                        <HStack gap={1.5} vAlign="center" className="flex-none">
                          <Text
                            hasTabularNumbers
                            weight={o === spacing.mostOpen ? "semibold" : undefined}
                          >
                            {formatM(o.distance)}
                          </Text>
                          <SpaceBadge status={playerStatus(o.distance)} />
                        </HStack>
                      </HStack>
                    }
                    description={
                      <ProgressBar
                        label={t.metrics.opennessRowAria(
                          nameOf(o.player),
                          nameOf(o.defender)
                        )}
                        isLabelHidden
                        value={Math.min(OPEN_FULL_M, o.distance)}
                        max={OPEN_FULL_M}
                        variant={o === spacing.mostOpen ? "success" : "neutral"}
                      />
                    }
                  />
                );
              })}
            </List>
            <p className="mt-2 text-xs text-muted">
              {t.metrics.opennessRule}
            </p>
          </>
        ) : (
          <Text color="secondary">{t.metrics.noMetricsFrame}</Text>
        )}
        {hasSlots && <p className="text-xs text-muted">{t.metrics.slotScope}</p>}
      </PanelSection>

      {selected && (
        <SelectedPlayerCard selected={selected} xy={selectedXy} spacing={observedSpacing} />
      )}

      <Divider />

      <PanelSection title={t.metrics.spacingTitle} aside={t.metrics.spacingAside}>
        <List density="compact" edge="flush">
          {[
            {
              label: t.metrics.attackWidth,
              value: metrics?.attack_width_m,
              change: delta?.attack_width_m,
            },
            {
              label: t.metrics.defenseWidth,
              value: metrics?.defense_width_m,
              change: delta?.defense_width_m,
            },
            {
              label: t.metrics.meanSpace,
              value: metrics?.attack_mean_nearest_defender_m,
              change: delta?.attack_mean_nearest_defender_m,
            },
          ].map((item) => {
            const change = formatDelta(item.change);
            return (
              <ListItem
                key={item.label}
                label={item.label}
                endContent={
                  <Text hasTabularNumbers>
                    <Text weight="semibold" hasTabularNumbers>
                      {formatMetric(item.value)}
                    </Text>
                    {change && (
                      <Text color="secondary" hasTabularNumbers>
                        {" "}
                        ({change})
                      </Text>
                    )}
                  </Text>
                }
              />
            );
          })}
          {teamGeometry.map(([label, value]) => (
            <ListItem
              key={label}
              label={label}
              endContent={
                <Text weight="semibold" hasTabularNumbers>
                  {value ?? "–"}
                </Text>
              }
            />
          ))}
        </List>
        {!observedSpacing && (
          <p className="text-xs text-muted">{t.metrics.geometryUnavailable}</p>
        )}
      </PanelSection>

      <Divider />

      <PanelSection title={t.metrics.scenesTitle} aside={t.metrics.sceneCount(result.scenes.length)}>
        {result.scenes.length === 0 ? (
          <Text color="secondary">{t.metrics.noScenes}</Text>
        ) : (
          <List density="compact">
            {result.scenes.map((s) => (
              <ListItem
                key={s.id}
                isSelected={scene?.id === s.id}
                onClick={() => onSelectScene(s)}
                label={serverText(s.title, locale)}
                description={`${formatMs(s.start_ms)} – ${formatMs(s.end_ms)}`}
                endContent={
                  s.review_state === "review_required" ? (
                    <Badge variant="warning" label={t.metrics.needsReview} />
                  ) : whatIfSceneIds.has(s.id) ? (
                    <Badge label="What-if" />
                  ) : undefined
                }
              />
            ))}
          </List>
        )}
      </PanelSection>

      <Selector
        label={t.metrics.trailPlayerLabel}
        placeholder={t.metrics.trailPlayerPlaceholder}
        options={[
          { type: "section", title: t.metrics.offenseSection, options: attackers.map(playerOption) },
          { type: "section", title: t.metrics.defenseSection, options: defenders.map(playerOption) },
        ]}
        value={selectedPlayerId}
        onChange={onSelectPlayer}
        hasClear
        width="100%"
      />

      <Divider />

      <PipelineSummary result={result} />
    </VStack>
  );
};
