import { highlightColor, type SelectionInfo } from "@endpaper/engine";
import { ANNOTATION_COLORS } from "./annotationColors";

export interface HighlightMenuProps {
  readonly selection: SelectionInfo;
  readonly onPick: (color: string) => void;
  readonly onDismiss: () => void;
}

/**
 * Selection popover (SPEC §5.1 `selection` event, §8 "selection menu…
 * anchored to `SelectionInfo.rect`"). Positioned with the rect the engine
 * hands us directly — this component never reaches into the content iframe
 * to compute its own position (SPEC §8, agent charter).
 */
export function HighlightMenu({
  selection,
  onPick,
  onDismiss,
}: HighlightMenuProps) {
  const { rect } = selection;
  return (
    <div
      role="menu"
      aria-label="Highlight"
      className="fixed z-10 flex items-center gap-1 rounded border border-[var(--ep-border)] bg-[var(--ep-bg)] p-1 shadow"
      style={{ left: rect.x, top: rect.y + rect.height + 4 }}
    >
      {ANNOTATION_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          role="menuitem"
          aria-label={`Highlight ${color}`}
          onClick={() => onPick(color)}
          className="h-6 w-6 rounded-full border border-[var(--ep-border)] focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
          style={{ backgroundColor: highlightColor(color) }}
        />
      ))}
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss highlight menu"
        className="ml-1 px-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
      >
        ×
      </button>
    </div>
  );
}
