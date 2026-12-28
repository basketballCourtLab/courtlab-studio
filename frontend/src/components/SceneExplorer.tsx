import React, { useState } from "react";
import { ChevronDown, X } from "lucide-react";
import type {
  ActionKey,
  FiltersResponse,
  SceneFilterParams,
  SceneSummary,
  SortBy,
  SpatialEventPoint,
  StatsSummaryResponse,
} from "../types/studio";
import { useI18n, type TranslateFn, type TranslationKey } from "../lib/i18n";
import { quarterShort } from "../lib/playCopy";
import { actionLabel, formatGameClock, formatMeters, formatPct } from "../lib/spacing";
import { ActionGlyph } from "./Court";
import { MiniCourtMap } from "./MiniCourtMap";

interface SceneExplorerProps {
  /** Below 1024px only the active panel shows. */
  active: boolean;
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

const REGION_KEYS: Record<string, TranslationKey> = {
  ra: "explorer.region.ra",
  far: "explorer.region.far",
  backcourt: "explorer.region.backcourt",
  paint: "explorer.region.paint",
  midrange: "explorer.region.midrange",
  key: "explorer.region.key",
  top: "explorer.region.top",
  "left corner three": "explorer.region.leftCornerThree",
  "right corner three": "explorer.region.rightCornerThree",
  "left wing three": "explorer.region.leftWingThree",
  "right wing three": "explorer.region.rightWingThree",
  "top three": "explorer.region.topThree",
  "left corner": "explorer.region.leftCorner",
  "right corner": "explorer.region.rightCorner",
  "left wing": "explorer.region.leftWing",
  "right wing": "explorer.region.rightWing",
  "left elbow": "explorer.region.leftElbow",
  "right elbow": "explorer.region.rightElbow",
  "left slot": "explorer.region.leftSlot",
  "right slot": "explorer.region.rightSlot",
  "low post": "explorer.region.lowPost",
  "high post": "explorer.region.highPost",
};

const select = "field py-1.5! lg:min-h-10! lg:text-sm!";

/** "left wing three" -> localized label, falling back to capitalized raw value. */
function regionLabel(t: TranslateFn, region: string | null | undefined): string | null {
  if (!region) return null;
  const key = REGION_KEYS[region.toLowerCase()];
  if (key) return t(key);
  return region[0].toUpperCase() + region.slice(1);
}

export const SceneExplorer: React.FC<SceneExplorerProps> = ({
  active,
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
  const { t } = useI18n();
  const [filtersOpen, setFiltersOpen] = useState(false); // below 1024px only
  const hasActiveFilter = Boolean(
    filters.game_id ||
      filters.action ||
      filters.period !== "" ||
      filters.has_screen !== null ||
      (filters.sort_by && filters.sort_by !== "default")
  );
  const missingRate = stats?.missing_history_rate ?? null;

  const actionTabs: { value: ActionKey | ""; label: string }[] = [
    { value: "", label: t("explorer.all") },
    { value: "pass", label: actionLabel(t, "pass") },
    { value: "drive", label: actionLabel(t, "drive") },
    { value: "shot", label: actionLabel(t, "shot") },
  ];

  return (
    <aside
      aria-label={t("explorer.aria")}
      className={`flex min-h-0 min-w-0 flex-col border-r border-rule text-[15px] max-lg:overflow-y-auto max-lg:border-r-0 ${
        active ? "" : "max-lg:hidden!"
      }`}
    >
      <div className="shrink-0 space-y-2.5 border-b border-rule px-4 pt-3 pb-3">
        <div className="flex min-h-9 items-center justify-between gap-2">
          <h2 className="font-[650]">
            {t("explorer.title")} <span className="ml-1 font-normal text-muted tabular-nums">{totalScenes}</span>
          </h2>
          <div className="flex items-center gap-1">
            {hasActiveFilter && (
              <button type="button" onClick={onResetFilters} className="pick text-sm lg:-mr-3 lg:min-h-9!">
                {t("explorer.clearFilters")}
              </button>
            )}
            <button
              type="button"
              onClick={() => setFiltersOpen((open) => !open)}
              className="btn lg:hidden"
              aria-expanded={filtersOpen}
              aria-controls="play-filters"
            >
              {t("explorer.filters")}
              <ChevronDown size={16} className={filtersOpen ? "rotate-180" : ""} aria-hidden="true" />
            </button>
          </div>
        </div>

        {activeJobTitle && (
          <div className="flex items-center justify-between gap-2 rounded bg-selected pl-3">
            <span className="truncate font-semibold">{activeJobTitle}</span>
            <button
              type="button"
              onClick={onClearJob}
              className="flex size-11 flex-none items-center justify-center"
              title={t("explorer.backToAcb")}
              aria-label={t("explorer.closeImported")}
            >
              <X size={18} />
            </button>
          </div>
        )}

        <div className="flex gap-1">
          {actionTabs.map((tab) => (
            <button
              key={tab.value || "all"}
              type="button"
              aria-pressed={(filters.action ?? "") === tab.value}
              onClick={() => onChangeFilters({ ...filters, action: tab.value })}
              className="pick flex-1 truncate px-1! lg:min-h-10!"
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div id="play-filters" className={`space-y-2.5 ${filtersOpen ? "" : "max-lg:hidden"}`}>
          <div className="grid grid-cols-2 gap-2">
            <select
              value={filters.game_id ?? ""}
              onChange={(e) => onChangeFilters({ ...filters, game_id: e.target.value })}
              className={select}
              aria-label={t("explorer.gameAria")}
            >
              <option value="">{t("explorer.allGames")}</option>
              {(filtersMeta?.games ?? []).map((g) => (
                <option key={g} value={g}>
                  {t("explorer.gameLabel", { id: g })}
                </option>
              ))}
            </select>
            <select
              value={filters.period === undefined || filters.period === "" ? "" : String(filters.period)}
              onChange={(e) =>
                onChangeFilters({ ...filters, period: e.target.value === "" ? "" : Number(e.target.value) })
              }
              className={select}
              aria-label={t("explorer.quarterAria")}
            >
              <option value="">{t("explorer.allQuarters")}</option>
              {(filtersMeta?.periods ?? [1, 2, 3, 4]).map((p) => (
                <option key={p} value={String(p)}>
                  {quarterShort(t, p)}
                </option>
              ))}
            </select>
            <select
              value={filters.has_screen == null ? "" : String(filters.has_screen)}
              onChange={(e) =>
                onChangeFilters({ ...filters, has_screen: e.target.value === "" ? null : e.target.value === "true" })
              }
              className={select}
              aria-label={t("explorer.screenAria")}
            >
              <option value="">{t("explorer.anyScreen")}</option>
              <option value="true">{t("explorer.withScreen")}</option>
              <option value="false">{t("explorer.noScreen")}</option>
            </select>
            <select
              value={filters.sort_by ?? "default"}
              onChange={(e) => onChangeFilters({ ...filters, sort_by: e.target.value as SortBy })}
              className={select}
              aria-label={t("explorer.sortAria")}
            >
              <option value="default">{t("explorer.sortDefault")}</option>
              <option value="drive_score">{t("explorer.sortDrive")}</option>
              <option value="openness">{t("explorer.sortOpenness")}</option>
              <option value="ade">{t("explorer.sortAde")}</option>
            </select>
          </div>

          <MiniCourtMap
            points={eventPoints}
            selectedSceneId={selectedSceneId}
            fanMode={fanMode}
            onSelectScene={onSelectScene}
          />
        </div>

        <p className="text-[13px] text-muted tabular-nums" title={stats?.denominator_label}>
          {stats?.avg_max_openness_m != null && `${t("explorer.avgOpen", { meters: formatMeters(stats.avg_max_openness_m, 1) })} `}
          {t("explorer.notSeen", { pct: formatPct(missingRate, 1) })}
        </p>
        {stats?.low_sample_warning && (
          <p className="text-[13px] font-semibold text-warn">
            {t(stats.total_scenes === 1 ? "explorer.lowSampleOne" : "explorer.lowSampleMany", {
              count: stats.total_scenes,
            })}
          </p>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2 max-lg:flex-none max-lg:overflow-visible">
        {scenes.length === 0 ? (
          <p className="px-4 py-10 text-center text-muted">
            {loading ? t("explorer.loading") : t("explorer.empty")}
          </p>
        ) : (
          scenes.map((scene) => {
            const m = scene.meta;
            const drive = scene.policy_scores?.[1] ?? scene.scores?.[1] ?? null;
            const where = regionLabel(t, m.region) ?? (m.game_id ? t("explorer.gameLabel", { id: m.game_id }) : scene.id);
            return (
              <button
                key={scene.id}
                type="button"
                aria-pressed={scene.id === selectedSceneId}
                onClick={() => onSelectScene(scene.id)}
                className="grid w-full grid-cols-[38px_minmax(0,1fr)_auto] items-center gap-x-3 rounded px-2 py-2 max-lg:min-h-14 text-left tabular-nums hover:bg-selected/50 aria-pressed:bg-selected"
              >
                <span className="text-muted">
                  {fanMode ? (
                    <span className="block text-center font-[650]" aria-label={t("explorer.moveHidden")}>
                      ?
                    </span>
                  ) : scene.action ? (
                    <ActionGlyph action={scene.action} width={38} title={actionLabel(t, scene.action)} />
                  ) : (
                    <span className="block text-center" aria-label={t("explorer.moveNotRecorded")}>
                      –
                    </span>
                  )}
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold">
                    {quarterShort(t, m.period)} {formatGameClock(m.game_clock)}
                    {m.has_screen && <span className="ml-2 text-[13px] font-normal text-muted">{t("common.screen")}</span>}
                  </span>
                  <span className="block truncate text-[13px] text-muted">{where}</span>
                </span>
                <span className="text-right">
                  <span className="block" title={t("explorer.openTitle")}>
                    {t("explorer.openMeters", { meters: formatMeters(scene.anchor_metrics.max_openness_m, 1) })}
                  </span>
                  <span className="block text-[13px] text-muted">
                    {fanMode && drive !== null ? (
                      <span title={t("explorer.driveTitle")}>
                        {t("explorer.driveValue", { score: Math.round(drive * 100) })}
                      </span>
                    ) : (
                      <>
                        {m.home_score != null && m.away_score != null && `${m.home_score}–${m.away_score}`}
                        {!fanMode && m.observed_ade_m != null && (
                          <span title={t("explorer.errorTitle")}> ±{m.observed_ade_m.toFixed(2)}</span>
                        )}
                      </>
                    )}
                  </span>
                </span>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
};
