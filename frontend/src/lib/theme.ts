import { useSyncExternalStore } from "react";

/**
 * Site theme: night (default), day, or whatever the device prefers.
 * index.html applies the stored choice before the first paint; this module
 * keeps <html data-theme> in step afterwards, across tabs and OS changes.
 */
export type ThemePreference = "dark" | "light" | "system";
export type Theme = "dark" | "light";

export const THEME_KEY = "worldofcodes-theme";
const QUERY = "(prefers-color-scheme: light)";
const THEME_COLOR: Record<Theme, string> = { dark: "#0a1020", light: "#f5f7fc" };

function read(): ThemePreference {
  try {
    const value = globalThis.localStorage?.getItem(THEME_KEY);
    return value === "light" || value === "system" ? value : "dark";
  } catch {
    return "dark";
  }
}

const media = typeof matchMedia === "function" ? matchMedia(QUERY) : null;
let preference: ThemePreference = read();
const listeners = new Set<() => void>();

export function resolveTheme(choice: ThemePreference): Theme {
  if (choice === "system") return media?.matches ? "light" : "dark";
  return choice;
}

function apply() {
  if (typeof document === "undefined") return;
  const theme = resolveTheme(preference);
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[theme]);
  listeners.forEach((listener) => listener());
}

apply();
media?.addEventListener?.("change", () => {
  if (preference === "system") apply();
});
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== THEME_KEY) return;
    preference = read();
    apply();
  });
}

export function setThemePreference(next: ThemePreference) {
  preference = next;
  try {
    globalThis.localStorage?.setItem(THEME_KEY, next);
  } catch {
    /* storage may be denied; the choice still applies to this visit */
  }
  apply();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const snapshot = () => `${preference}:${resolveTheme(preference)}`;

export function useTheme() {
  const [choice, theme] = useSyncExternalStore(subscribe, snapshot, snapshot).split(":") as [ThemePreference, Theme];
  return { preference: choice, theme };
}
