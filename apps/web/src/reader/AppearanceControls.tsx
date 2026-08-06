import type { ReaderTheme } from "@endpaper/ui";
import {
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  useAppearanceStore,
} from "./appearanceStore";

const THEME_OPTIONS: readonly ReaderTheme[] = [
  "light",
  "sepia",
  "gray",
  "dark",
  "system",
];

/**
 * STUB appearance controls (SPEC §8 settings sheet, minimal M1-6 slice):
 * theme select + font size, wired to the appearance store. `ReaderScreen`
 * observes the store and forwards changes to `EngineHost.setAppearance` /
 * `setFlow` — this component never touches the engine directly.
 */
export function AppearanceControls() {
  const theme = useAppearanceStore((s) => s.theme);
  const fontSize = useAppearanceStore((s) => s.fontSize);
  const flow = useAppearanceStore((s) => s.flow);
  const setTheme = useAppearanceStore((s) => s.setTheme);
  const setFontSize = useAppearanceStore((s) => s.setFontSize);
  const setFlow = useAppearanceStore((s) => s.setFlow);

  return (
    <fieldset
      className="flex flex-wrap items-center gap-4 border-t border-[var(--ep-border)] p-2"
      aria-label="Appearance"
    >
      <label className="flex flex-col text-sm">
        Theme
        <select
          value={theme}
          onChange={(e) => setTheme(e.target.value as ReaderTheme)}
          className="rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
        >
          {THEME_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col text-sm">
        Font size
        <input
          type="number"
          min={MIN_FONT_SIZE}
          max={MAX_FONT_SIZE}
          value={fontSize}
          onChange={(e) => setFontSize(Number(e.target.value))}
          className="w-20 rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
        />
      </label>

      <fieldset className="flex flex-col text-sm">
        <legend>Flow</legend>
        <label className="flex items-center gap-1">
          <input
            type="radio"
            name="flow"
            value="paginated"
            checked={flow === "paginated"}
            onChange={() => setFlow("paginated")}
          />
          Paginated
        </label>
        <label className="flex items-center gap-1">
          <input
            type="radio"
            name="flow"
            value="scrolled"
            checked={flow === "scrolled"}
            onChange={() => setFlow("scrolled")}
          />
          Scrolled
        </label>
      </fieldset>
    </fieldset>
  );
}
