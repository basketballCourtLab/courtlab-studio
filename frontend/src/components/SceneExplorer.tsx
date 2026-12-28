import React from "react";
import { AlertTriangle, Filter, Layers, RotateCcw, Shield, X } from "lucide-react";
import type {
  ActionKey,
  FiltersResponse,
  SceneFilterParams,
  SceneSummary,
  SortBy,
  SpatialEventPoint,
  StatsSummaryResponse,
} from "../types/studio";
import {
  ACTION_COLOR,
  ACTION_LABEL_KO,
  formatGameClock,
  formatMeters,
  formatPct,
} from "../lib/spacing";
import { MiniCourtMap } from "./MiniCourtMap";

interface SceneExplorerProps {
  filtersMeta: FiltersResponse | null;
  filters: SceneFilterParams;
  onChangeFilters: (next: SceneFilterParams) => void;
  onResetFilters: () => void;
  scenes: SceneSummary[];
  totalScenes: number;
  selectedSceneId: string | null;
  onSelectScene: (sceneId: string) => void;
  stats: StatsSummaryResponse | null;
  eventPoints: SpatialEventPoint[];
  loading: boolean;
  fanMode: boolean;
  activeJobTitle: string | null;
  onClearJob: () => void;
}

const ACTION_TABS: { value: ActionKey | ""; label: string }[] = [
  { value: "", label: "전체" },
  { value: "pass", label: "패스" },
  { value: "drive", label: "돌파" },
  { value: "shot", label: "슛" },
];

export const SceneExplorer: React.FC<SceneExplorerProps> = ({
  filtersMeta,
  filters,
  onChangeFilters,
  onResetFilters,
  scenes,
  totalScenes,
  selectedSceneId,
  onSelectScene,
  stats,
  eventPoints,
  loading,
  fanMode,
  activeJobTitle,
  onClearJob,
}) => {
  const hasActiveFilter = Boolean(
    filters.game_id ||
      filters.action ||
      filters.period !== "" ||
      filters.has_screen !== null ||
      (filters.sort_by && filters.sort_by !== "default")
  );

  const missingRate = stats?.missing_history_rate ?? null;

  return (
    <aside className="flex h-full min-h-0 flex-col border-r border-[#252D38] bg-[#13181F]">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-[#252D38] px-3 py-2">
        <div className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-wider text-[#CBD5E1]">
          <Filter className="h-3.5 w-3.5 text-[#FF9225]" />
          <span>장면 탐색기</span>
        </div>
        {hasActiveFilter && (
          <button
            type="button"
            onClick={onResetFilters}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[#8A95A5] hover:bg-white/5 hover:text-[#F1F3F5]"
          >
            <RotateCcw className="h-2.5 w-2.5" />
            초기화
          </button>
        )}
      </div>

      {/* Active Job Pill */}
      {activeJobTitle && (
        <div className="mx-2.5 mt-2 flex items-center justify-between gap-2 rounded-lg border border-sky-400/40 bg-sky-400/10 px-2.5 py-1.5 text-[11px] text-sky-200">
          <div className="flex min-w-0 items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate font-medium">Job: {activeJobTitle}</span>
          </div>
          <button
            type="button"
            onClick={onClearJob}
            className="rounded p-0.5 hover:bg-white/10"
            title="기본 데이터셋으로 복귀"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="shrink-0 space-y-2 border-b border-[#252D38] px-2.5 py-2.5">
        {/* Action pill group */}
        <div className="grid grid-cols-4 gap-1 rounded-lg border border-[#252D38] bg-[#0F141B] p-0.5">
          {ACTION_TABS.map((tab) => {
            const active = (filters.action ?? "") === tab.value;
            return (
              <button
                key={tab.value || "all"}
                type="button"
                onClick={() => onChangeFilters({ ...filters, action: tab.value })}
                className={`rounded-md py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? "bg-[#252D38] text-[#F1F3F5] shadow-xs"
                    : "text-[#8A95A5] hover:text-[#CBD5E1]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Game & Period & Sort */}
        <div className="grid grid-cols-2 gap-1.5">
          <select
            value={filters.game_id ?? ""}
            onChange={(e) => onChangeFilters({ ...filters, game_id: e.target.value })}
            className="rounded-md border border-[#252D38] bg-[#0F141B] px-2 py-1 text-[11px] text-[#E2E8F0] focus:border-[#4CE0CE] focus:outline-none"
            aria-label="경기 선택"
          >
            <option value="">전체 경기</option>
            {(filtersMeta?.games ?? []).map((g) => (
              <option key={g} value={g}>
                경기 {g}
              </option>
            ))}
          </select>

          <select
            value={filters.period === undefined || filters.period === "" ? "" : String(filters.period)}
            onChange={(e) =>
              onChangeFilters({
                ...filters,
                period: e.target.value === "" ? "" : Number(e.target.value),
              })
            }
            className="rounded-md border border-[#252D38] bg-[#0F141B] px-2 py-1 text-[11px] text-[#E2E8F0] focus:border-[#4CE0CE] focus:outline-none"
            aria-label="쿼터 선택"
          >
            <option value="">전체 쿼터</option>
            {(filtersMeta?.periods ?? [1, 2, 3, 4]).map((p) => (
              <option key={p} value={String(p)}>
                Q{p}
              </option>
            ))}
          </select>
        </div>

        {/* Screen filter & Sort */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              const next =
                filters.has_screen === null || filters.has_screen === undefined
                  ? true
                  : filters.has_screen === true
                    ? false
                    : null;
              onChangeFilters({ ...filters, has_screen: next });
            }}
            className={`inline-flex items-center justify-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
              filters.has_screen === true
                ? "border-[#FF9225]/60 bg-[#FF9225]/15 text-[#FFB366]"
                : filters.has_screen === false
                  ? "border-[#4CE0CE]/50 bg-[#4CE0CE]/10 text-[#4CE0CE]"
                  : "border-[#252D38] bg-[#0F141B] text-[#9AA5B4] hover:text-[#E2E8F0]"
            }`}
            title="클릭하여 스크린 필터 전환 (전체 → 스크린 있음 → 스크린 없음)"
          >
            <Shield className="h-3 w-3" />
            {filters.has_screen === true
              ? "스크린 있음"
              : filters.has_screen === false
                ? "스크린 없음"
                : "스크린 전체"}
          </button>

          <select
            value={filters.sort_by ?? "default"}
            onChange={(e) =>
              onChangeFilters({ ...filters, sort_by: e.target.value as SortBy })
            }
            className="rounded-md border border-[#252D38] bg-[#0F141B] px-2 py-1 text-[11px] text-[#E2E8F0] focus:border-[#4CE0CE] focus:outline-none"
            aria-label="정렬 기준"
          >
            <option value="default">정렬: 기본</option>
            <option value="drive_score">돌파 후보순</option>
            <option value="openness">공간 여유순</option>
            <option value="ade">모델 오차순</option>
          </select>
        </div>

        {/* Hooplark Spatial Event Map */}
        <MiniCourtMap
          points={eventPoints}
          selectedSceneId={selectedSceneId}
          fanMode={fanMode}
          onSelectScene={onSelectScene}
        />

        {/* Transparent Stats Summary Bar */}
        <div
          className="flex flex-wrap items-center justify-between gap-1 rounded-md border border-[#252D38] bg-[#0F141B] px-2 py-1 text-[10.5px]"
          title={stats?.denominator_label ?? "Eligible 5Hz pre-event windows"}
        >
          <span className="font-mono-num text-[#CBD5E1]">
            표본 <strong>N={totalScenes}</strong>
          </span>
          <span className="font-mono-num text-[#8A95A5]">
            미관측{" "}
            <strong
              className={
                missingRate !== null && missingRate > 0.05
                  ? "text-[#F59E0B]"
                  : "text-[#CBD5E1]"
              }
            >
              {formatPct(missingRate, 1)}
            </strong>
          </span>
          {stats?.avg_max_openness_m != null && (
            <span className="font-mono-num text-[#4CE0CE]">
              평균 {formatMeters(stats.avg_max_openness_m, 1)}
            </span>
          )}
        </div>

        {stats?.low_sample_warning && (
          <div className="flex items-center gap-1.5 rounded-md border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2 py-1 text-[10px] text-[#FCD34D]">
            <AlertTriangle className="h-3 w-3 shrink-0" />
            <span>저표본 경고 (N={stats.total_scenes}) — 일반화 해석에 주의하세요</span>
          </div>
        )}
      </div>

      {/* Possession Card List */}
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-2.5 py-2">
        {loading && scenes.length === 0 ? (
          <div className="py-10 text-center text-[11.5px] text-[#687385]">
            공격권 목록을 불러오는 중...
          </div>
        ) : scenes.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#252D38] py-8 text-center text-[11.5px] text-[#687385]">
            조건에 맞는 공격권이 없습니다.
          </div>
        ) : (
          scenes.map((scene) => {
            const active = scene.id === selectedSceneId;
            const actionColor = scene.action ? ACTION_COLOR[scene.action] : "#94A3B8";
            const m = scene.meta;
            const am = scene.anchor_metrics;
            const drivePolicy = scene.policy_scores?.[1] ?? scene.scores?.[1] ?? null;

            return (
              <button
                key={scene.id}
                type="button"
                onClick={() => onSelectScene(scene.id)}
                className={`group w-full rounded-lg border px-2.5 py-2 text-left transition-all ${
                  active
                    ? "border-[#FF9225] bg-[#1C232D] shadow-[inset_3px_0_0_#FF9225]"
                    : "border-[#222A36] bg-[#151A21] hover:border-[#344052] hover:bg-[#19202A]"
                }`}
              >
                {/* Row 1: Action badge + clock + score */}
                <div className="mb-1 flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {fanMode ? (
                      <span className="rounded bg-[#252D38] px-1.5 py-0.5 text-[10px] font-semibold text-[#9AA5B4]">
                        ? 숨김
                      </span>
                    ) : (
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-[#0D1014]"
                        style={{ backgroundColor: actionColor }}
                      >
                        {scene.action ? ACTION_LABEL_KO[scene.action] : "미분류"}
                      </span>
                    )}
                    <span className="font-mono-num text-[11px] font-semibold text-[#E2E8F0]">
                      Q{m.period ?? "?"} {formatGameClock(m.game_clock)}
                    </span>
                    {m.has_screen && (
                      <span className="rounded border border-[#FF9225]/35 bg-[#FF9225]/10 px-1 py-0 text-[9.5px] font-medium text-[#FFB366]">
                        SCR
                      </span>
                    )}
                  </div>
                  <span className="font-mono-num shrink-0 text-[10.5px] text-[#8A95A5]">
                    {m.home_score != null && m.away_score != null
                      ? `${m.home_score}-${m.away_score}`
                      : m.game_id ?? ""}
                  </span>
                </div>

                {/* Row 2: Region + openness + ADE */}
                <div className="flex items-center justify-between gap-2 text-[10.5px] text-[#8A95A5]">
                  <span className="truncate">{m.region || m.game_id || scene.id}</span>
                  <div className="flex shrink-0 items-center gap-2 font-mono-num">
                    <span className="text-[#4CE0CE]" title="기준 프레임 최대 여유 거리">
                      {formatMeters(am.max_openness_m, 1)}
                    </span>
                    {!fanMode && m.observed_ade_m != null && (
                      <span className="text-[#687385]" title="관측 대비 모델 ADE">
                        ±{m.observed_ade_m.toFixed(2)}
                      </span>
                    )}
                    {fanMode && drivePolicy != null && (
                      <span className="text-[#FFB366]" title="돌파 후보 점수 (사전 확률 보정)">
                        D {(drivePolicy * 100).toFixed(0)}%
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
};
