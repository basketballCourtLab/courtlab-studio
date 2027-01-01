import type { PredictionAction } from "../types/api";

export type GamePhase =
  | "SCENE_SELECTION"
  | "WATCH"
  | "DECIDE"
  | "COMPARE"
  | "NEXT_SCENE";

/** How much of the play is shown before the decision. */
export const WATCH_WINDOW_MS = 2000;

export interface GameState {
  phase: GamePhase;
  sceneOrder: string[];
  activeDemoId: string | null;
  completedDemoIds: string[];
  /** The decision moment. Null until the active scene has loaded. */
  anchorMs: number | null;
  watchStartMs: number | null;
  selectedAction: PredictionAction | null;
  /** Passes only. */
  selectedReceiverId: string | null;
  /** Changes whenever playback must restart. Never reset, so every restart is a new value. */
  replayNonce: number;
  /** Set in NEXT_SCENE. Null there: every scenario is complete. */
  nextDemoId: string | null;
}

export type GameEvent =
  /** With initialDemoId (a deep link), play starts there if nothing is active yet. */
  | { type: "SYNC_CATALOG"; demoIds: string[]; initialDemoId?: string | null }
  | { type: "SELECT_SCENE"; demoId: string }
  | { type: "SCENE_READY"; demoId: string; anchorMs: number; watchWindowMs?: number }
  | { type: "WATCH_COMPLETE" }
  | { type: "REPLAY_SETUP" }
  | { type: "CHOOSE_ACTION"; action: PredictionAction; receiverId?: string | null }
  | { type: "REPLAY_COMPARE" }
  | { type: "RETRY_DECISION" }
  | { type: "ENTER_NEXT_SCENE" }
  | { type: "PROCEED_NEXT_SCENE" }
  | { type: "BACK_TO_SELECTION" }
  /** Back to the scene list with no scenario completed. */
  | { type: "RESTART_GAME" };

export const initialGameState: GameState = {
  phase: "SCENE_SELECTION",
  sceneOrder: [],
  activeDemoId: null,
  completedDemoIds: [],
  anchorMs: null,
  watchStartMs: null,
  selectedAction: null,
  selectedReceiverId: null,
  replayNonce: 0,
  nextDemoId: null,
};

/** What really happened, and any What-if, stay hidden until the user has decided. */
export const canRevealOutcome = (state: GameState): boolean =>
  state.phase === "COMPARE" || state.phase === "NEXT_SCENE";

export const isDecisionFrozen = (state: GameState): boolean => state.phase === "DECIDE";

/** The next uncompleted scenario after the active one, wrapping around. Null: all are complete. */
export function nextScenarioId(
  sceneOrder: string[],
  activeDemoId: string | null,
  completedDemoIds: string[]
): string | null {
  const from = activeDemoId === null ? -1 : sceneOrder.indexOf(activeDemoId);
  const upcoming = [...sceneOrder.slice(from + 1), ...sceneOrder.slice(0, from + 1)];
  return upcoming.find((id) => !completedDemoIds.includes(id)) ?? null;
}

/** Nothing of the previous scene may survive into the next one. */
const clearedScene = {
  anchorMs: null,
  watchStartMs: null,
  selectedAction: null,
  selectedReceiverId: null,
  nextDemoId: null,
} satisfies Partial<GameState>;

const watchScene = (state: GameState, demoId: string): GameState => ({
  ...state,
  ...clearedScene,
  phase: "WATCH",
  activeDemoId: demoId,
});

const toSelection = (state: GameState): GameState => ({
  ...state,
  ...clearedScene,
  phase: "SCENE_SELECTION",
  activeDemoId: null,
});

/** Events that do not apply in the current phase return the same state object. */
export function gameReducer(state: GameState, event: GameEvent): GameState {
  switch (event.type) {
    case "SYNC_CATALOG": {
      const sceneOrder = [...new Set(event.demoIds)];
      const completedDemoIds = state.completedDemoIds.filter((id) => sceneOrder.includes(id));
      const synced = { ...state, sceneOrder, completedDemoIds };
      if (state.activeDemoId !== null) {
        if (!sceneOrder.includes(state.activeDemoId)) return toSelection(synced);
        return state.phase === "NEXT_SCENE"
          ? { ...synced, nextDemoId: nextScenarioId(sceneOrder, state.activeDemoId, completedDemoIds) }
          : synced;
      }
      const initial = event.initialDemoId;
      return initial && sceneOrder.includes(initial) ? watchScene(synced, initial) : synced;
    }

    case "SELECT_SCENE":
      return watchScene(state, event.demoId);

    case "SCENE_READY": {
      // Only while watching: the anchor must not move under a decision or a comparison.
      if (state.phase !== "WATCH" || event.demoId !== state.activeDemoId) return state;
      const { anchorMs, watchWindowMs = WATCH_WINDOW_MS } = event;
      return { ...state, anchorMs, watchStartMs: Math.max(0, anchorMs - watchWindowMs) };
    }

    case "WATCH_COMPLETE":
      // Without an anchor the scene has not loaded, so there is no moment to decide at.
      return state.phase === "WATCH" && state.anchorMs !== null ? { ...state, phase: "DECIDE" } : state;

    case "REPLAY_SETUP":
      return state.phase === "DECIDE"
        ? { ...state, phase: "WATCH", replayNonce: state.replayNonce + 1 }
        : state;

    case "CHOOSE_ACTION":
      if (state.phase !== "DECIDE" && state.phase !== "COMPARE") return state;
      return {
        ...state,
        phase: "COMPARE",
        selectedAction: event.action,
        selectedReceiverId: event.action === "pass" ? event.receiverId ?? null : null,
        replayNonce: state.replayNonce + 1,
      };

    case "REPLAY_COMPARE":
      return state.phase === "COMPARE" ? { ...state, replayNonce: state.replayNonce + 1 } : state;

    case "RETRY_DECISION":
      return state.phase === "COMPARE"
        ? { ...state, phase: "DECIDE", selectedAction: null, selectedReceiverId: null }
        : state;

    case "ENTER_NEXT_SCENE": {
      if (state.phase !== "COMPARE" || state.activeDemoId === null) return state;
      const completedDemoIds = [...new Set([...state.completedDemoIds, state.activeDemoId])];
      return {
        ...state,
        phase: "NEXT_SCENE",
        completedDemoIds,
        nextDemoId: nextScenarioId(state.sceneOrder, state.activeDemoId, completedDemoIds),
      };
    }

    case "PROCEED_NEXT_SCENE":
      if (state.phase !== "NEXT_SCENE") return state;
      return state.nextDemoId === null ? toSelection(state) : watchScene(state, state.nextDemoId);

    case "BACK_TO_SELECTION":
      return toSelection(state);

    case "RESTART_GAME":
      return { ...toSelection(state), completedDemoIds: [] };
  }
}
