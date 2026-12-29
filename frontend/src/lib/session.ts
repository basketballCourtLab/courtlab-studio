import { useCallback, useEffect, useState } from "react";

/** Calls made in this browser tab. */
export interface SessionScore {
  correct: number;
  total: number;
  streak: number;
  best: number;
  /** Plays already counted. Calling one again, after seeing the answer, changes nothing. */
  called: string[];
}

const KEY = "courtlab.session";
const EMPTY: SessionScore = { correct: 0, total: 0, streak: 0, best: 0, called: [] };

function read(): SessionScore {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as SessionScore | null;
    const counts = saved && [saved.correct, saved.total, saved.streak, saved.best];
    return counts?.every((n) => Number.isInteger(n) && n >= 0) && Array.isArray(saved?.called) ? saved! : EMPTY;
  } catch {
    return EMPTY; // storage can be blocked
  }
}

export function useSessionScore() {
  const [score, setScore] = useState(read);

  useEffect(() => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(score));
    } catch {
      // the score then lasts until the page is reloaded
    }
  }, [score]);

  const record = useCallback((playId: string, right: boolean) => {
    setScore((prev) => {
      if (prev.called.includes(playId)) return prev;
      const streak = right ? prev.streak + 1 : 0;
      return {
        correct: prev.correct + (right ? 1 : 0),
        total: prev.total + 1,
        streak,
        best: Math.max(prev.best, streak),
        called: [...prev.called, playId],
      };
    });
  }, []);

  return { score, record };
}
