export type Theme = "light" | "dark";

const KEY = "courtlab-theme";
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

function savedTheme(): Theme | null {
  try {
    const value = localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null; // storage can be blocked
  }
}

export function currentTheme(): Theme {
  return savedTheme() ?? (systemDark.matches ? "dark" : "light");
}

const listeners = new Set<() => void>();

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function apply() {
  document.documentElement.dataset.theme = currentTheme();
  listeners.forEach((listener) => listener());
}

/** Follow the system theme until the reader picks one. */
export function initTheme() {
  apply();
  systemDark.addEventListener("change", apply);
}

export function setTheme(theme: Theme) {
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // the choice then lasts until the page is reloaded
  }
  document.documentElement.dataset.theme = theme;
  listeners.forEach((listener) => listener());
}
