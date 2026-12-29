/** Base path configured by Vite (`/` locally, `/courtlab-studio/` on GitHub Pages). */
export const BASE_URL = import.meta.env.BASE_URL.endsWith("/")
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

/** Build an app-relative path respecting Vite's base URL. */
export function appPath(subpath = ""): string {
  return `${BASE_URL}${subpath.replace(/^\/+/, "")}`;
}

/** True when the current browser path points to the `/studio` route under BASE_URL. */
export function isStudioPath(): boolean {
  const pathname = window.location.pathname;
  const stripped = pathname.startsWith(BASE_URL)
    ? pathname.slice(BASE_URL.length)
    : pathname.replace(/^\/+/, "");
  return stripped.replace(/\/+$/, "") === "studio";
}
