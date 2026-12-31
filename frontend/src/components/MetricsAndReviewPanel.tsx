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
import type { BallStatus, DataSource, Player, PredictionAction, Result, ReviewIssue, Scene } from "../types/api";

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

const BALL_STATUS_TEXT: Record<BallStatus, string> = {
  verified: "공 위치 표시",
  unverified_hidden: "WM-09 기준 미채택 · 숨김",
  not_available: "공 정보 없음",
};

/** Openness bars are full at this distance. */
const OPEN_FULL_M = 8;

const PanelSection: React.FC<{
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, aside, children }) => (
  <VStack as="section" gap={2}>
    <HStack hAlign="between" vAlign="center" gap={2}>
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
  const { total, observed, review } = useMemo(() => {
    const frames = result.scenes.flatMap((s) => s.frames);
    return {
      total: frames.length,
      observed: frames.filter((f) => f.positions.some((p) => p.xy_m !== null)).length,
      review: frames.filter((f) => f.review_state === "review_required").length,
    };
  }, [result.scenes]);

  const ball = BALL_STATUS_TEXT[result.pipeline_meta?.ball_status ?? "not_available"];

  return (
    <Collapsible
      defaultIsOpen={review > 0}
      trigger={<Text weight="semibold">데이터 상태</Text>}
    >
      <VStack gap={3} paddingBlockStart={2}>
        <MetadataList>
          <MetadataListItem label="출처">{SOURCE_LABELS[result.data_source]}</MetadataListItem>
          <MetadataListItem label="공">{ball}</MetadataListItem>
          <MetadataListItem label="관측 프레임">
            {total > 0 ? `${observed} / ${total}` : "–"}
          </MetadataListItem>
          <MetadataListItem label="검토 필요">
            {total > 0 ? `${review} (${Math.round((review / total) * 100)}%)` : "–"}
          </MetadataListItem>
        </MetadataList>
        <Text type="supporting" as="p">
          {result.pipeline_meta?.caveat || SOURCE_CAVEATS[result.data_source]}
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

const comparisonColumns = (action: PredictionAction) => [
  {
    key: "label",
    header: "단위 m",
    width: proportional(1, { minWidth: 88 }),
    renderCell: (row: ComparisonRow) => <Text className="[word-break:keep-all]">{row.label}</Text>,
  },
  {
    key: "before",
    header: "기준",
    width: pixel(52),
    align: "end" as const,
    renderCell: (row: ComparisonRow) => (
      <Text hasTabularNumbers color="secondary">
        {formatCell(row.before)}
      </Text>
    ),
  },
  {
    key: "actual",
    header: "실제 +1초",
    width: pixel(72),
    align: "end" as const,
    renderCell: (row: ComparisonRow) => (
      <Text hasTabularNumbers>{formatCell(row.actual)}</Text>
    ),
  },
  {
    key: "after",
    header: `${ACTION_LABELS[action]} +1초`,
    width: pixel(72),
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
  const { anchorMs, before, after } = whatIf;
  const actual = useMemo(
    () => getActualAfter(result, anchorMs)?.spacing ?? null,
    [result, anchorMs]
  );
  const columns = useMemo(() => comparisonColumns(action), [action]);
  const row = (label: string, key: "attackWidth" | "defenseWidth" | "meanNearest"): ComparisonRow => ({
    label,
    before: before[key],
    actual: actual?.[key] ?? null,
    after: after[key],
  });
  return (
    <PanelSection title="What-if 스페이싱 비교" aside={`기준 ${formatMs(anchorMs)}`}>
      <Table<ComparisonRow>
        data={[
          row("공격 폭", "attackWidth"),
          row("수비 폭", "defenseWidth"),
          row("평균 수비 여유", "meanNearest"),
        ]}
        columns={columns}
        idKey="label"
        density="compact"
        aria-label="What-if 스페이싱 비교"
      />
    </PanelSection>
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

  const playerOption = (player: Player) => ({
    value: player.id,
    label: positionByPlayerId.get(player.id) ? player.label : `${player.label} (누락)`,
  });

  return (
    <VStack gap={6} className="min-w-0">
      {needsReview && (
        <Banner
          status="warning"
          title="검토가 필요한 장면입니다"
          description={
            combinedIssues.length > 0
              ? combinedIssues
                  .map((issue) => {
                    const info = ISSUE_LABELS[issue];
                    return info?.detail ? `${info.label}: ${info.detail}` : info?.label ?? issue;
                  })
                  .join(" ")
              : "이 장면 또는 현재 프레임은 수동 검토가 필요합니다."
          }
        />
      )}

      {whatIf && mode !== "actual" && (
        <WhatIfComparison result={result} whatIf={whatIf} action={mode} />
      )}

      <PanelSection
        title="공격수별 수비 여유"
        aside={obs.hasObservation && obs.frame ? formatMs(obs.frame.t_ms) : "관측 없음"}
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
                        <Text maxLines={1}>{o.player.label}</Text>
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
                        label={`${o.player.label}, 최근접 수비수 ${o.defender.label}`}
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
              선수별 기준: 여유 있음 ≥ 3.0 m · 보통 1.8–3.0 m · 막힘 &lt; 1.8 m
            </p>
          </>
        ) : (
          <Text color="secondary">간격 지표가 없는 프레임입니다.</Text>
        )}
      </PanelSection>

      <Divider />

      <PanelSection title="공간 지표" aside="괄호는 직전 관측 대비">
        <List density="compact" edge="flush">
          {[
            {
              label: "공격 폭",
              value: metrics?.attack_width_m,
              change: delta?.attack_width_m,
            },
            {
              label: "수비 폭",
              value: metrics?.defense_width_m,
              change: delta?.defense_width_m,
            },
            {
              label: "평균 수비 여유",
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
        </List>
      </PanelSection>

      <Divider />

      <PanelSection title="장면" aside={`${result.scenes.length}개`}>
        {result.scenes.length === 0 ? (
          <Text color="secondary">검출된 장면이 없습니다.</Text>
        ) : (
          <List density="compact">
            {result.scenes.map((s) => (
              <ListItem
                key={s.id}
                isSelected={scene?.id === s.id}
                onClick={() => onSelectScene(s)}
                label={s.title}
                description={`${formatMs(s.start_ms)} – ${formatMs(s.end_ms)}`}
                endContent={
                  s.review_state === "review_required" ? (
                    <Badge variant="warning" label="검토 필요" />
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
        label="이동 궤적을 볼 선수"
        placeholder="선수 선택"
        options={[
          { type: "section", title: "공격", options: attackers.map(playerOption) },
          { type: "section", title: "수비", options: defenders.map(playerOption) },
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
