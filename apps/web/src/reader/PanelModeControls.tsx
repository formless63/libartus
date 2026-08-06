import type { PanelRelocation } from "@libartus/engine";

/**
 * Panel-mode chrome (SPEC §8): the toggle to enter/leave panel mode, and — once
 * in it — panel prev/next, a full-page toggle (the keyboard/AT-accessible
 * alternative to the long-press gesture), and an `aria-live` "Panel X of N"
 * readout. Purely presentational: every action is a passed callback wired to the
 * PanelHost API in {@link ReaderScreen}. Contrast rides the theme CSS variables
 * (≥4.5 on all four themes, SPEC §8).
 */
export interface PanelModeControlsProps {
  readonly panelsAvailable: boolean;
  readonly panelMode: boolean;
  readonly fullPage: boolean;
  readonly panel: PanelRelocation | null;
  readonly onToggleMode: () => void;
  readonly onToggleFullPage: () => void;
  readonly onPrev: () => void;
  readonly onNext: () => void;
}

const BTN =
  "rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]";

export function PanelModeControls({
  panelsAvailable,
  panelMode,
  fullPage,
  panel,
  onToggleMode,
  onToggleFullPage,
  onPrev,
  onNext,
}: PanelModeControlsProps) {
  if (!panelsAvailable) return null;

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={onToggleMode}
        aria-pressed={panelMode}
        className={BTN}
      >
        {panelMode ? "Exit panels" : "Panel mode"}
      </button>

      {panelMode && (
        <>
          <button
            type="button"
            onClick={onPrev}
            aria-label="Previous panel"
            className={BTN}
          >
            ‹
          </button>
          <button
            type="button"
            onClick={onNext}
            aria-label="Next panel"
            className={BTN}
          >
            ›
          </button>
          <button
            type="button"
            onClick={onToggleFullPage}
            aria-pressed={fullPage}
            className={BTN}
          >
            Full page
          </button>
          <span
            aria-live="polite"
            className="text-sm text-[var(--ep-muted)] tabular-nums"
          >
            {panel && !panel.fullPage && !panel.fallback
              ? `Panel ${panel.panel} of ${panel.panelCount}`
              : "Full page"}
          </span>
        </>
      )}
    </div>
  );
}
