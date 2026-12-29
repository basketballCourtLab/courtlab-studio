import {
  ACTION_ORDER,
  type ActionKey,
  type BenchmarkMetrics,
  type FiltersResponse,
  type FramePlayers,
  type HealthResponse,
  type JobCreatePayload,
  type JobRecord,
  type Point,
  type ReviewCreatePayload,
  type ReviewRecord,
  type SceneDetail,
  type SceneFilterParams,
  type SceneListResponse,
  type SceneMeta,
  type SceneSummary,
  type SimilarMatch,
  type SimilarRef,
  type SimilarResponse,
  type SpatialEventPoint,
  type SpatialEventsResponse,
  type StatsSummaryResponse,
} from "../types/studio";
import { normalizeScene } from "../lib/court";
import { BASE_URL } from "../lib/paths";
import { computeSpacingMetrics, isValidPoint } from "../lib/spacing";
import { ApiError } from "./client";

const LOW_SAMPLE_THRESHOLD = 30;
const MAX_STATIC_JOBS = 20;
const MAX_STATIC_REVIEWS = 200;
const MIN_OBSERVED_PER_SIDE = 3;
const REVIEWS_STORAGE_KEY = "courtlab.static.reviews.v1";

interface RawSceneFile {
  version: number;
  dataset_info?: Record<string, unknown>;
  scenes: RawSceneInput[];
}

interface RawSceneInput {
  id: string;
  action?: ActionKey | null;
  scores?: [number, number, number] | null;
  policy_scores?: [number, number, number] | null;
  actual: FramePlayers[];
  paths: [FramePlayers[], FramePlayers[], FramePlayers[]];
  mode_weights?: number[][] | null;
  all_mode_paths?: FramePlayers[][][] | null;
  history?: FramePlayers[] | null;
  actor_probs?: number[] | null;
  actual_actor_slot?: number | null;
  similar_ids?: SimilarRef[] | null;
  meta?: SceneMeta | null;
}

interface StaticDataset {
  datasetInfo: Record<string, unknown>;
  scenes: Map<string, SceneDetail>;
  sceneList: SceneDetail[];
}

interface StoredJob {
  record: JobRecord;
  scenes: Map<string, SceneDetail>;
  sceneList: SceneDetail[];
}

type LatencyRecorder = (clientMs: number, serverMs: number | null) => void;

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function mean(values: (number | null | undefined)[], digits = 3): number | null {
  let sum = 0;
  let count = 0;
  for (const v of values) {
    if (typeof v === "number" && Number.isFinite(v)) {
      sum += v;
      count++;
    }
  }
  return count > 0 ? roundTo(sum / count, digits) : null;
}

function missingRate(frames: FramePlayers[] | null | undefined): number | null {
  if (!frames || frames.length === 0) return null;
  let total = 0;
  let missing = 0;
  for (const frame of frames) {
    for (const pt of frame) {
      total++;
      if (!isValidPoint(pt)) missing++;
    }
  }
  return total > 0 ? roundTo(missing / total, 4) : null;
}

function clonePoint(pt: Point | undefined): Point {
  return isValidPoint(pt) ? [pt[0], pt[1]] : null;
}

function cloneFrame(frame: FramePlayers): FramePlayers {
  const out: FramePlayers = [];
  for (let i = 0; i < 10; i++) out.push(clonePoint(frame[i]));
  return out;
}

function buildScene(raw: RawSceneInput): SceneDetail {
  const actual = raw.actual.map(cloneFrame);
  const paths: [FramePlayers[], FramePlayers[], FramePlayers[]] = [
    raw.paths[0].map(cloneFrame),
    raw.paths[1].map(cloneFrame),
    raw.paths[2].map(cloneFrame),
  ];
  const history = raw.history ? raw.history.map(cloneFrame) : null;
  const meta: SceneMeta = { ...(raw.meta ?? {}) };
  const future = actual.slice(1);

  if (meta.missing_history_rate == null) {
    meta.missing_history_rate = missingRate(history);
  }
  if (meta.missing_future_rate == null) {
    meta.missing_future_rate = missingRate(future);
  }
  if (future.length > 0 && raw.scores && raw.scores.length === 3) {
    let bestIdx = 0;
    if (raw.scores[1] > raw.scores[bestIdx]) bestIdx = 1;
    if (raw.scores[2] > raw.scores[bestIdx]) bestIdx = 2;
    const predicted = paths[bestIdx];
    const allErrors: number[] = [];
    const actorErrors: number[] = [];
    const len = Math.min(predicted.length, future.length);
    for (let f = 0; f < len; f++) {
      for (let slot = 0; slot < 10; slot++) {
        const p = predicted[f][slot];
        const o = future[f][slot];
        if (isValidPoint(p) && isValidPoint(o)) {
          const d = Math.hypot(p[0] - o[0], p[1] - o[1]);
          allErrors.push(d);
          if (slot === raw.actual_actor_slot) actorErrors.push(d);
        }
      }
    }
    if (meta.observed_ade_m == null) meta.observed_ade_m = mean(allErrors);
    if (meta.actor_ade_m == null) meta.actor_ade_m = mean(actorErrors);
  }

  return {
    id: raw.id,
    action: raw.action ?? null,
    scores: raw.scores ?? null,
    policy_scores: raw.policy_scores ?? null,
    actual,
    paths,
    mode_weights: raw.mode_weights ?? null,
    all_mode_paths: raw.all_mode_paths ?? null,
    history,
    actor_probs: raw.actor_probs ?? null,
    actual_actor_slot: raw.actual_actor_slot ?? null,
    similar_ids: raw.similar_ids ?? [],
    meta,
    frame_metrics: {
      actual_metrics: actual.map((f) => computeSpacingMetrics(f)),
      path_metrics: {
        pass: paths[0].map((f) => computeSpacingMetrics(f)),
        drive: paths[1].map((f) => computeSpacingMetrics(f)),
        shot: paths[2].map((f) => computeSpacingMetrics(f)),
      },
    },
  };
}

function summarize(scene: SceneDetail): SceneSummary {
  const anchor = scene.frame_metrics?.actual_metrics[0] ?? computeSpacingMetrics(scene.actual[0]);
  return {
    id: scene.id,
    action: scene.action,
    scores: scene.scores,
    policy_scores: scene.policy_scores ?? null,
    actor_probs: scene.actor_probs ?? null,
    actual_actor_slot: scene.actual_actor_slot ?? null,
    anchor_metrics: {
      attack_width_m: anchor.attack_width_m,
      defense_width_m: anchor.defense_width_m,
      max_openness_m: anchor.max_openness_m,
      most_open_slot: anchor.most_open_slot,
    },
    meta: scene.meta,
    has_history: scene.history != null,
    has_multi_mode: scene.all_mode_paths != null,
  };
}

type Side = [number, number][];

function anchorSides(scene: SceneDetail): [Side, Side] | null {
  const frame = scene.actual[0];
  if (!frame) return null;
  const offense: Side = [];
  const defense: Side = [];
  for (let i = 0; i < 5; i++) {
    const p = frame[i];
    if (isValidPoint(p)) offense.push(p);
  }
  for (let i = 5; i < 10; i++) {
    const p = frame[i];
    if (isValidPoint(p)) defense.push(p);
  }
  if (Math.min(offense.length, defense.length) < MIN_OBSERVED_PER_SIDE) return null;
  const meanX = offense.reduce((acc, p) => acc + p[0], 0);
  const sign = meanX < 0 ? -1 : 1;
  const rotate = (side: Side): Side =>
    side
      .map(([x, y]): [number, number] => [sign * x, sign * y])
      .sort((a, b) => a[1] - b[1]);
  return [rotate(offense), rotate(defense)];
}

function combinations<T>(items: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (items.length < k) return [];
  const result: T[][] = [];
  const pick = (start: number, chosen: T[]) => {
    if (chosen.length === k) {
      result.push([...chosen]);
      return;
    }
    for (let i = start; i <= items.length - (k - chosen.length); i++) {
      chosen.push(items[i]);
      pick(i + 1, chosen);
      chosen.pop();
    }
  };
  pick(0, []);
  return result;
}

function alignSides(a: Side, b: Side): [Side, Side] {
  if (a.length > b.length) {
    const [sb, sa] = alignSides(b, a);
    return [sa, sb];
  }
  if (a.length === b.length) return [a, b];
  let best: Side = b.slice(0, a.length);
  let bestCost = Infinity;
  for (const cand of combinations(b, a.length)) {
    let cost = 0;
    for (let i = 0; i < a.length; i++) {
      const dx = a[i][0] - cand[i][0];
      const dy = a[i][1] - cand[i][1];
      cost += dx * dx + dy * dy;
    }
    if (cost < bestCost) {
      bestCost = cost;
      best = cand;
    }
  }
  return [a, best];
}

function anchorSimilarity(a: SceneDetail, b: SceneDetail): number | null {
  const sa = anchorSides(a);
  const sb = anchorSides(b);
  if (!sa || !sb) return null;
  const [offA, offB] = alignSides(sa[0], sb[0]);
  const [defA, defB] = alignSides(sa[1], sb[1]);
  const u: number[] = [];
  const w: number[] = [];
  for (const [sideA, sideB] of [
    [offA, offB],
    [defA, defB],
  ] as [Side, Side][]) {
    for (let i = 0; i < sideA.length; i++) {
      u.push(sideA[i][0], sideA[i][1]);
      w.push(sideB[i][0], sideB[i][1]);
    }
  }
  let dot = 0;
  let normU = 0;
  let normW = 0;
  for (let i = 0; i < u.length; i++) {
    dot += u[i] * w[i];
    normU += u[i] * u[i];
    normW += w[i] * w[i];
  }
  const cosine = dot / (Math.sqrt(normU) * Math.sqrt(normW) + 1e-8);
  return roundTo(Math.max(0, Math.min(1, (cosine + 1) / 2)), 3);
}

function contrastReason(query: SceneDetail, match: SceneDetail): string {
  const game = match.meta.game_id ? ` (경기 ${match.meta.game_id})` : "";
  const chosen = match.action ?? "미상 행동";
  if (query.action === null) return `유사한 배치의 사례: ${chosen} 선택${game}`;
  if (match.action === query.action) return `유사한 배치에서 동일하게 ${chosen} 선택${game}`;
  return `유사한 배치에서 ${query.action} 대신 ${chosen} 선택${game}`;
}

function matchesFilters(scene: SceneDetail, params: SceneFilterParams): boolean {
  if (params.action && scene.action !== params.action) return false;
  if (params.game_id && scene.meta.game_id !== params.game_id) return false;
  if (params.off_team_id && scene.meta.off_team_id !== params.off_team_id) return false;
  if (params.period !== undefined && params.period !== "" && scene.meta.period !== Number(params.period)) {
    return false;
  }
  if (params.has_screen !== undefined && params.has_screen !== null && scene.meta.has_screen !== params.has_screen) {
    return false;
  }
  if (params.region && scene.meta.region !== params.region) return false;
  if (params.outcome && scene.meta.outcome !== params.outcome) return false;
  return true;
}

function validatePayload(payload: Record<string, unknown>): RawSceneFile {
  if (!payload || typeof payload !== "object") {
    throw new ApiError(422, "Payload must be a JSON object.");
  }
  if (payload.version !== 1) {
    throw new ApiError(422, "Only CONTRACT v1 (version: 1) payloads are supported.");
  }
  if (!Array.isArray(payload.scenes)) {
    throw new ApiError(422, "Payload must contain a scenes array.");
  }
  for (const s of payload.scenes as unknown[]) {
    if (!s || typeof s !== "object") throw new ApiError(422, "Invalid scene entry.");
    const rec = s as Record<string, unknown>;
    if (typeof rec.id !== "string" || !rec.id.trim()) {
      throw new ApiError(422, "Each scene must have a non-empty string id.");
    }
    if (!Array.isArray(rec.actual) || (rec.actual.length !== 1 && rec.actual.length !== 6)) {
      throw new ApiError(422, `Scene ${rec.id}: actual must have 1 or 6 frames.`);
    }
    if (
      !Array.isArray(rec.paths) ||
      rec.paths.length !== 3 ||
      rec.paths.some((p) => !Array.isArray(p) || p.length !== 5)
    ) {
      throw new ApiError(422, `Scene ${rec.id}: paths must have shape [3][5][10][2].`);
    }
  }
  return payload as unknown as RawSceneFile;
}

function loadStoredReviews(): ReviewRecord[] {
  try {
    const raw = localStorage.getItem(REVIEWS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ReviewRecord[]) : [];
  } catch {
    return [];
  }
}

function saveStoredReviews(reviews: ReviewRecord[]): void {
  try {
    localStorage.setItem(REVIEWS_STORAGE_KEY, JSON.stringify(reviews));
  } catch {
    // Ignore storage quota errors in private browsing.
  }
}

function randomHex(len: number): string {
  const bytes = new Uint8Array(Math.ceil(len / 2));
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, len);
}

export function createStaticApi(recordLatency: LatencyRecorder) {
  let datasetPromise: Promise<StaticDataset> | null = null;
  const jobs = new Map<string, StoredJob>();
  let reviews: ReviewRecord[] = loadStoredReviews();

  const loadDataset = (): Promise<StaticDataset> => {
    if (!datasetPromise) {
      const t0 = performance.now();
      datasetPromise = fetch(`${BASE_URL}data/scenes.json`)
        .then(async (res) => {
          if (!res.ok) throw new ApiError(res.status, `Failed to load static dataset (HTTP ${res.status})`);
          const parsed = (await res.json()) as RawSceneFile;
          const sceneList = parsed.scenes.map(buildScene);
          const scenes = new Map(sceneList.map((s) => [s.id, s]));
          recordLatency(performance.now() - t0, 0);
          return { datasetInfo: parsed.dataset_info ?? {}, scenes, sceneList };
        })
        .catch((err) => {
          datasetPromise = null;
          throw err;
        });
    }
    return datasetPromise;
  };

  const getPool = async (jobId?: string): Promise<{ scenes: Map<string, SceneDetail>; sceneList: SceneDetail[] }> => {
    const ds = await loadDataset();
    if (!jobId) return ds;
    const job = jobs.get(jobId);
    if (!job) throw new ApiError(404, `job not found or expired: ${jobId}`);
    return job;
  };

  const methodologyNote = (ds: StaticDataset, poolList: SceneDetail[], jobId?: string): string => {
    let note =
      "공간 지표는 기준 시점(t=0.0s, 이벤트 0.2초 전)의 관측 좌표로 계산한 장면별 값의 단순 평균(m)입니다. " +
      "관측 공백은 0으로 대체하지 않고 제외하며, 지표별 유효 표본 수는 sample_counts에 표시합니다. " +
      "ADE는 원점수 1순위 행동의 경로와 실제 관측 1초의 평균 거리(m)입니다. " +
      `N<${LOW_SAMPLE_THRESHOLD}이면 표본 부족으로 표시합니다. 관찰 통계이며 인과 효과나 득점 확률이 아닙니다.`;
    const counts = new Map<string | null, number>();
    for (const s of poolList) counts.set(s.action, (counts.get(s.action) ?? 0) + 1);
    const uniqueCounts = new Set(counts.values());
    if (counts.size === ACTION_ORDER.length && uniqueCounts.size === 1) {
      note += " 이 데이터는 행동별 동일 개수로 추출되어 행동 비율(share)은 실제 경기의 선택 빈도가 아닙니다.";
    }
    if (!jobId && ds.datasetInfo.split === "fold0_heldout_val") {
      note +=
        " 장면은 스크린 포함·관측 완전성·모델 점수 순으로 우선 선별되어, " +
        "평균 ADE는 전체 검증 성능(benchmark)을 대표하지 않습니다.";
    }
    return note;
  };

  return {
    async getHealth(): Promise<HealthResponse> {
      const ds = await loadDataset();
      const info = ds.datasetInfo;
      return {
        status: "ok",
        dataset_source: String(info.source ?? "Static dataset"),
        is_synthetic: Boolean(info.is_synthetic),
        model_name: String(info.model_name ?? "WM-03 B_rel512"),
        model_checkpoint: typeof info.model_checkpoint === "string" ? info.model_checkpoint : null,
        scene_count: ds.sceneList.length,
        job_count: jobs.size,
        review_count: reviews.length,
        benchmark: (info.benchmark as BenchmarkMetrics | null | undefined) ?? null,
        caveat: typeof info.caveat === "string" ? info.caveat : null,
        read_only: false,
      };
    },

    async getFilters(jobId?: string): Promise<FiltersResponse> {
      const { sceneList } = await getPool(jobId);
      const games = new Set<string>();
      const teams = new Set<string>();
      const periods = new Set<number>();
      const regions = new Set<string>();
      const outcomes = new Set<string>();
      for (const s of sceneList) {
        if (s.meta.game_id) games.add(s.meta.game_id);
        if (s.meta.off_team_id) teams.add(s.meta.off_team_id);
        if (typeof s.meta.period === "number") periods.add(s.meta.period);
        if (s.meta.region) regions.add(s.meta.region);
        if (s.meta.outcome) outcomes.add(s.meta.outcome);
      }
      return {
        games: [...games].sort(),
        teams: [...teams].sort(),
        actions: [...ACTION_ORDER],
        periods: [...periods].sort((a, b) => a - b),
        regions: [...regions].sort(),
        outcomes: [...outcomes].sort(),
        total_scenes: sceneList.length,
      };
    },

    async getScenes(params: SceneFilterParams = {}): Promise<SceneListResponse> {
      const { sceneList } = await getPool(params.job_id);
      let filtered = sceneList.filter((s) => matchesFilters(s, params));
      const sortBy = params.sort_by ?? "default";
      if (sortBy !== "default") {
        const keyVal = (s: SceneDetail): number | null => {
          if (sortBy === "drive_score") return s.scores ? -s.scores[1] : null;
          if (sortBy === "openness") {
            const open = s.frame_metrics?.actual_metrics[0]?.max_openness_m;
            return open != null ? -open : null;
          }
          return s.meta.observed_ade_m ?? null;
        };
        filtered = [...filtered].sort((a, b) => {
          const va = keyVal(a);
          const vb = keyVal(b);
          if (va === null && vb === null) return 0;
          if (va === null) return 1;
          if (vb === null) return -1;
          return va - vb;
        });
      }
      const offset = params.offset ?? 0;
      const limit = params.limit ?? 250;
      return {
        total: filtered.length,
        items: filtered.slice(offset, offset + limit).map(summarize),
      };
    },

    async getSceneDetail(sceneId: string, jobId?: string): Promise<SceneDetail> {
      const ds = await loadDataset();
      const job = jobId ? jobs.get(jobId) : undefined;
      const found = job?.scenes.get(sceneId) ?? ds.scenes.get(sceneId);
      if (!found) throw new ApiError(404, `scene not found: ${sceneId}`);
      return normalizeScene(found);
    },

    async getSimilarScenes(
      sceneId: string,
      topK = 3,
      preferContrast = true,
      jobId?: string
    ): Promise<SimilarResponse> {
      const ds = await loadDataset();
      const job = jobId ? jobs.get(jobId) : undefined;
      const query = job?.scenes.get(sceneId) ?? ds.scenes.get(sceneId);
      if (!query) throw new ApiError(404, `scene not found: ${sceneId}`);

      const matches: SimilarMatch[] = [];
      if (preferContrast && ds.scenes.get(sceneId) === query && query.similar_ids) {
        for (const ref of query.similar_ids) {
          const target = ds.scenes.get(ref.id);
          if (target) {
            matches.push({ ...ref, scene: normalizeScene(target) });
            if (matches.length >= topK) break;
          }
        }
      }

      if (matches.length < topK) {
        const used = new Set<string>([query.id, ...matches.map((m) => m.id)]);
        const candidates: { sameAction: boolean; sim: number; scene: SceneDetail }[] = [];
        for (const scene of ds.sceneList) {
          const sameChance = query.meta.chance_id != null && scene.meta.chance_id === query.meta.chance_id;
          if (used.has(scene.id) || sameChance) continue;
          const sim = anchorSimilarity(query, scene);
          if (sim !== null) {
            const sameAction = preferContrast && query.action !== null && scene.action === query.action;
            candidates.push({ sameAction, sim, scene });
          }
        }
        candidates.sort((a, b) => {
          if (a.sameAction !== b.sameAction) return a.sameAction ? 1 : -1;
          return b.sim - a.sim;
        });
        for (const c of candidates.slice(0, topK - matches.length)) {
          matches.push({
            id: c.scene.id,
            similarity: c.sim,
            action: c.scene.action,
            contrast_reason: contrastReason(query, c.scene),
            scene: normalizeScene(c.scene),
          });
        }
      }

      return { query_scene_id: sceneId, matches };
    },

    async getStatsSummary(params: SceneFilterParams = {}): Promise<StatsSummaryResponse> {
      const ds = await loadDataset();
      const { sceneList } = await getPool(params.job_id);
      const filtered = sceneList.filter((s) => matchesFilters(s, params));
      const total = filtered.length;
      const anchorOf = (s: SceneDetail) => s.frame_metrics?.actual_metrics[0] ?? computeSpacingMetrics(s.actual[0]);

      return {
        total_scenes: total,
        denominator_label: !params.job_id
          ? "Eligible 5Hz pre-event windows (t = -2.0s..+1.0s, 10 players visible at anchor)"
          : "Scenes in the uploaded CONTRACT v1 file (anchor may contain unobserved players)",
        low_sample_warning: total < LOW_SAMPLE_THRESHOLD,
        missing_history_rate: mean(filtered.map((s) => s.meta.missing_history_rate), 4),
        missing_future_rate: mean(filtered.map((s) => s.meta.missing_future_rate), 4),
        avg_attack_width_m: mean(filtered.map((s) => anchorOf(s).attack_width_m)),
        avg_defense_width_m: mean(filtered.map((s) => anchorOf(s).defense_width_m)),
        avg_max_openness_m: mean(filtered.map((s) => anchorOf(s).max_openness_m)),
        avg_observed_ade_m: mean(filtered.map((s) => s.meta.observed_ade_m)),
        avg_cv_ade_m: mean(filtered.map((s) => s.meta.cv_ade_m)),
        by_action: ACTION_ORDER.map((action) => {
          const group = filtered.filter((s) => s.action === action);
          return {
            action,
            count: group.length,
            share: total > 0 ? roundTo(group.length / total, 4) : 0,
            avg_attack_width_m: mean(group.map((s) => anchorOf(s).attack_width_m)),
            avg_max_openness_m: mean(group.map((s) => anchorOf(s).max_openness_m)),
            avg_ade_m: mean(group.map((s) => s.meta.observed_ade_m)),
          };
        }),
        methodology_note: methodologyNote(ds, sceneList, params.job_id),
      };
    },

    async getSpatialEvents(params: SceneFilterParams = {}): Promise<SpatialEventsResponse> {
      const { sceneList } = await getPool(params.job_id);
      const filtered = sceneList.filter((s) => matchesFilters(s, params));
      const points: SpatialEventPoint[] = [];
      for (const s of filtered) {
        let loc = s.meta.event_location ?? null;
        if (!loc && s.actual_actor_slot != null) {
          const pt = s.actual[0]?.[s.actual_actor_slot];
          if (isValidPoint(pt)) loc = pt;
        }
        if (!loc) continue;
        const anchor = s.frame_metrics?.actual_metrics[0] ?? computeSpacingMetrics(s.actual[0]);
        points.push({
          id: s.id,
          action: s.action,
          x: loc[0],
          y: loc[1],
          outcome: s.meta.outcome ?? null,
          pts_scored: s.meta.pts_scored ?? null,
          has_screen: s.meta.has_screen ?? null,
          max_openness_m: anchor.max_openness_m,
          game_id: s.meta.game_id ?? null,
          period: s.meta.period ?? null,
          game_clock: s.meta.game_clock ?? null,
        });
      }
      return { total: points.length, points };
    },

    async listJobs(): Promise<JobRecord[]> {
      return [...jobs.values()].reverse().map((j) => j.record);
    },

    async getJob(jobId: string): Promise<JobRecord> {
      const job = jobs.get(jobId);
      if (!job) throw new ApiError(404, `job not found or expired: ${jobId}`);
      return { ...job.record, scene_ids: job.sceneList.map((s) => s.id) };
    },

    async createJob(body: JobCreatePayload): Promise<JobRecord> {
      const parsed = validatePayload(body.payload);
      const sceneList = parsed.scenes.map(buildScene);
      const scenes = new Map(sceneList.map((s) => [s.id, s]));
      const now = new Date();
      const expires = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      const record: JobRecord = {
        job_id: `job_${randomHex(12)}`,
        title: body.title || `${body.source_type} ${now.toISOString().slice(0, 16).replace("T", " ")}Z`,
        status: sceneList.length > 0 ? "completed" : "review_pending",
        source_type: body.source_type,
        scene_count: sceneList.length,
        created_at: now.toISOString(),
        expires_at: expires.toISOString(),
        error: null,
      };
      while (jobs.size >= MAX_STATIC_JOBS) {
        const oldest = jobs.keys().next().value;
        if (oldest) jobs.delete(oldest);
        else break;
      }
      jobs.set(record.job_id, { record, scenes, sceneList });
      return record;
    },

    async listReviews(): Promise<ReviewRecord[]> {
      return [...reviews].reverse();
    },

    async createReview(body: ReviewCreatePayload): Promise<ReviewRecord> {
      if (reviews.length >= MAX_STATIC_REVIEWS) {
        throw new ApiError(
          429,
          `This server already stores ${reviews.length} notes, which is its limit. Delete a note before saving a new one.`
        );
      }
      const record: ReviewRecord = {
        ...body,
        id: `rev_${randomHex(12)}`,
        created_at: new Date().toISOString(),
      };
      reviews = [...reviews, record];
      saveStoredReviews(reviews);
      return record;
    },

    async deleteReview(reviewId: string): Promise<void> {
      const next = reviews.filter((r) => r.id !== reviewId);
      if (next.length === reviews.length) throw new ApiError(404, `review not found: ${reviewId}`);
      reviews = next;
      saveStoredReviews(reviews);
    },

    async downloadReviewsExport(): Promise<void> {
      const exported = [...reviews].reverse().map((r) => {
        const { id: review_id, scene_id, mode, step, note, ...rest } = r;
        return { id: scene_id, mode, step, note, review_id, ...rest };
      });
      const blob = new Blob([JSON.stringify(exported, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "review.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    },
  };
}
