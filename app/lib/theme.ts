import { useCallback, useEffect, useState } from "react";
import { storageKey } from "./storage";

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

const THEME_STORAGE = storageKey("theme");
const DARK_QUERY = "(prefers-color-scheme: dark)";

function isTheme(value: unknown): value is Theme {
  return typeof value === "string" && (THEMES as readonly string[]).includes(value);
}

/** The saved choice; "system" when nothing is saved or storage is unavailable. */
export function getTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_STORAGE);
    return isTheme(saved) ? saved : "system";
  } catch {
    return "system";
  }
}

/** Sets or clears the `dark` class on <html> for this choice. */
export function applyTheme(theme: Theme): void {
  const dark = theme === "dark" || (theme === "system" && window.matchMedia(DARK_QUERY).matches);
  document.documentElement.classList.toggle("dark", dark);
}

export function setTheme(theme: Theme): void {
  try {
    if (theme === "system") localStorage.removeItem(THEME_STORAGE);
    else localStorage.setItem(THEME_STORAGE, theme);
  } catch {
    // Private mode: the choice lasts until the page reloads.
  }
  applyTheme(theme);
}

/**
 * Inline <head> script: applies the saved theme before the first paint, so a dark-mode
 * user never sees a white flash, and follows the system while the choice is "system".
 * Kept in sync with getTheme and applyTheme by hand.
 */
export const THEME_SCRIPT = `(() => {
  const key = ${JSON.stringify(THEME_STORAGE)};
  const query = window.matchMedia(${JSON.stringify(DARK_QUERY)});
  const saved = () => { try { return localStorage.getItem(key); } catch { return null; } };
  const apply = () => {
    const theme = saved();
    document.documentElement.classList.toggle("dark", theme === "dark" || (theme !== "light" && query.matches));
  };
  apply();
  query.addEventListener("change", apply);
})();`;

/** The current choice and a setter, for the theme picker. */
export function useTheme(): [Theme, (theme: Theme) => void] {
  // "system" during server rendering; the real choice is read after mount.
  const [theme, setState] = useState<Theme>("system");
  useEffect(() => setState(getTheme()), []);
  const update = useCallback((next: Theme) => {
    setTheme(next);
    setState(next);
  }, []);
  return [theme, update];
}
