import { useCallback, useSyncExternalStore } from "react";

/** A phone held either way: narrow, or a short landscape screen. Matches the `short` variant in index.css. */
export const PHONE = "(max-width: 640px), (max-width: 1023px) and (max-height: 500px) and (orientation: landscape)";

export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    [query]
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}
