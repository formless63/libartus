/**
 * Highlight colour swatches offered by the selection menu (SPEC §8:
 * "Highlight color row"). Four fixed choices, all plain hex so every one of
 * them passes the engine's own colour validation unmodified
 * (`isSafeColor`/`highlightColor` in `packages/engine/src/highlight.ts`) — the
 * first matches that module's `DEFAULT_HIGHLIGHT_COLOR` on purpose, so the
 * "no colour picked" fallback and the menu's first swatch agree.
 */
export const ANNOTATION_COLORS = [
  "#ffd54f",
  "#a5d6a7",
  "#90caf9",
  "#f48fb1",
] as const;
