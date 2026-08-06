/**
 * Reader themes (SPEC §8): 4 presets + follow-system, expressed as CSS custom
 * property sets applied to the app root. Shared between web and mobile
 * shells, which is why this lives in `packages/ui` rather than `apps/web`.
 *
 * Contrast floor per §8: every pair below is checked ≥4.5:1 (body text on
 * background).
 */

import type { ReaderTheme } from "./types.js";

/** A theme concretely resolves to one of these — `system` picks one of them. */
export type ResolvedTheme = "light" | "sepia" | "gray" | "dark";

/**
 * CSS custom properties a theme sets on the root element. Extends the plain
 * string-keyed record `Appearance.theme` (SPEC §5.1) expects, so a `ThemeVars`
 * value can be passed straight through to `EngineHost.setAppearance`.
 */
export interface ThemeVars extends Readonly<Record<string, string>> {
  readonly "--ep-bg": string;
  readonly "--ep-fg": string;
  readonly "--ep-accent": string;
  readonly "--ep-muted": string;
  readonly "--ep-border": string;
}

/** The 4 preset CSS-variable sets (SPEC §8). */
export const THEME_VARS: Readonly<Record<ResolvedTheme, ThemeVars>> = {
  light: {
    "--ep-bg": "#ffffff",
    "--ep-fg": "#1a1a1a",
    "--ep-accent": "#2563eb",
    "--ep-muted": "#5f5f5f",
    "--ep-border": "#d9d9d9",
  },
  sepia: {
    "--ep-bg": "#f3e9d3",
    "--ep-fg": "#3a2f22",
    "--ep-accent": "#8a5a1e",
    "--ep-muted": "#6b5c47",
    "--ep-border": "#d8c6a3",
  },
  gray: {
    "--ep-bg": "#e6e6e6",
    "--ep-fg": "#1f1f1f",
    "--ep-accent": "#3b5bdb",
    "--ep-muted": "#4d4d4d",
    "--ep-border": "#bdbdbd",
  },
  dark: {
    "--ep-bg": "#121212",
    "--ep-fg": "#eaeaea",
    "--ep-accent": "#7aa2ff",
    "--ep-muted": "#a8a8a8",
    "--ep-border": "#3a3a3a",
  },
};

/** Resolve `system` against the platform's dark-mode preference. */
export function resolveTheme(
  theme: ReaderTheme,
  prefersDark: boolean,
): ResolvedTheme {
  if (theme !== "system") return theme;
  return prefersDark ? "dark" : "light";
}

/** Apply a resolved theme's CSS variables to an element (e.g. `document.documentElement`). */
export function applyThemeVars(
  element: HTMLElement,
  theme: ResolvedTheme,
): void {
  const vars = THEME_VARS[theme];
  for (const [prop, value] of Object.entries(vars)) {
    element.style.setProperty(prop, value);
  }
}
