import type { Frame, JobState, ReviewIssue, Scene } from "../types/api";

export const MAX_OBS_GAP_MS = 200;

export interface ResolvedObservation {
  frame: Frame | null;
  frameIdx: number;
  hasObservation: boolean;
  gapMs: number | null;
}

export function resolveFrameAtTime(
  scene: Scene | null,
  tMs: number
): ResolvedObservation {
  if (!scene || scene.frames.length === 0) {
    return { frame: null, frameIdx: -1, hasObservation: false, gapMs: null };
  }

  let matchedIdx = -1;
  for (let i = 0; i < scene.frames.length; i += 1) {
    if (scene.frames[i].t_ms <= tMs) {
      matchedIdx = i;
    } else {
      break;
    }
  }

  if (matchedIdx === -1) {
    return { frame: null, frameIdx: -1, hasObservation: false, gapMs: null };
  }

  const matchedFrame = scene.frames[matchedIdx];
  const gapMs = tMs - matchedFrame.t_ms;

  if (gapMs > MAX_OBS_GAP_MS) {
    return { frame: null, frameIdx: -1, hasObservation: false, gapMs };
  }

  return {
    frame: matchedFrame,
    frameIdx: matchedIdx,
    hasObservation: true,
    gapMs,
  };
}

export function findSceneAtTime(scenes: Scene[], tMs: number): Scene | null {
  if (scenes.length === 0) {
    return null;
  }

  for (const scene of scenes) {
    if (scene.start_ms <= tMs && tMs < scene.end_ms) {
      return scene;
    }
  }

  const last = scenes[scenes.length - 1];
  if (tMs === last.end_ms) {
    return last;
  }

  return null;
}

export function buildPlayerTrail(
  scene: Scene | null,
  playerId: string | null,
  upToFrameIdx: number
): [number, number][] {
  if (!scene || !playerId || upToFrameIdx < 0 || upToFrameIdx >= scene.frames.length) {
    return [];
  }

  const reversed: [number, number][] = [];

  for (let i = upToFrameIdx; i >= 0; i -= 1) {
    const frame = scene.frames[i];
    const pos = frame.positions.find((p) => p.player_id === playerId);
    if (!pos || pos.xy_m === null) {
      break;
    }

    reversed.push(pos.xy_m);

    if (i > 0) {
      const prevFrame = scene.frames[i - 1];
      if (frame.t_ms - prevFrame.t_ms > MAX_OBS_GAP_MS) {
        break;
      }
    }
  }

  return reversed.reverse();
}

export interface MetricsDelta {
  attack_width_m: number | null;
  defense_width_m: number | null;
  attack_mean_nearest_defender_m: number | null;
}

export function computeMetricsDelta(
  scene: Scene | null,
  frameIdx: number
): MetricsDelta {
  const empty: MetricsDelta = {
    attack_width_m: null,
    defense_width_m: null,
    attack_mean_nearest_defender_m: null,
  };

  if (!scene || frameIdx < 0 || frameIdx >= scene.frames.length) {
    return empty;
  }

  const currentMetrics = scene.frames[frameIdx].metrics;
  if (currentMetrics === null) {
    return empty;
  }

  for (let i = frameIdx - 1; i >= 0; i -= 1) {
    const prevMetrics = scene.frames[i].metrics;
    if (prevMetrics !== null) {
      return {
        attack_width_m: currentMetrics.attack_width_m - prevMetrics.attack_width_m,
        defense_width_m: currentMetrics.defense_width_m - prevMetrics.defense_width_m,
        attack_mean_nearest_defender_m:
          currentMetrics.attack_mean_nearest_defender_m -
          prevMetrics.attack_mean_nearest_defender_m,
      };
    }
  }

  return empty;
}

export function formatMs(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const totalTenths = Math.floor(clamped / 100);
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  return `${minutes}:${String(seconds).padStart(2, "0")}.${tenths}`;
}

export function formatTimestampLabel(ms: number): string {
  const clamped = Math.max(0, ms);
  const seconds = (clamped / 1000).toFixed(1);
  return `${seconds}초`;
}

export const JOB_STATE_META: Record<
  JobState,
  { label: string; tone: "neutral" | "info" | "ok" | "warn" | "danger" }
> = {
  queued: { label: "대기", tone: "neutral" },
  processing: { label: "분석 중", tone: "info" },
  ready: { label: "열기 가능", tone: "ok" },
  review_required: { label: "검토 필요", tone: "warn" },
  failed: { label: "오류", tone: "danger" },
};

export const ISSUE_LABELS: Record<
  ReviewIssue,
  { label: string; detail: string }
> = {
  missing_players: {
    label: "선수 누락",
    detail: "일부 선수가 화면에서 가려졌거나 인식되지 않아 간격 지표를 계산하지 않았습니다.",
  },
  unstable_tracks: {
    label: "추적 불안정",
    detail: "선수 위치 추적이 흔들리거나 번호가 바뀔 수 있어 원본 영상과 함께 확인이 필요합니다.",
  },
  uncalibrated: {
    label: "코트 보정 필요",
    detail: "카메라 각도나 코트 기준선이 충분히 맞춰지지 않아 실제 거리와 차이가 날 수 있습니다.",
  },
  quality_unreviewed: {
    label: "품질 미검토",
    detail: "자동 분석 결과에 대한 품질 확인이 아직 완료되지 않았습니다.",
  },
};
