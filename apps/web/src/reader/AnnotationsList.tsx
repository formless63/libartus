import { highlightColor } from "@libartus/engine";
import type { SessionAnnotation } from "./readerReducer";

export interface AnnotationsListProps {
  readonly annotations: readonly SessionAnnotation[];
  readonly onRemove: (id: string) => void;
}

/**
 * Minimal highlights sidebar (SPEC §8). Session-only: DB persistence of
 * annotations is a later milestone (SPEC §13 M1-7 note), so this simply
 * renders whatever `readerReducer` is holding for the current session and
 * calls back out to remove one.
 */
export function AnnotationsList({
  annotations,
  onRemove,
}: AnnotationsListProps) {
  if (annotations.length === 0) {
    return (
      <p className="px-2 py-1 text-sm text-[var(--ep-muted)]">
        No highlights yet.
      </p>
    );
  }

  return (
    <ul aria-label="Highlights" className="flex flex-col gap-1 p-2">
      {annotations.map((annotation) => (
        <li key={annotation.id} className="flex items-center gap-2 text-sm">
          <span
            aria-hidden="true"
            className="h-3 w-3 shrink-0 rounded-full border border-[var(--ep-border)]"
            style={{ backgroundColor: highlightColor(annotation.color) }}
          />
          <span className="flex-1 truncate">{annotation.text}</span>
          <button
            type="button"
            onClick={() => onRemove(annotation.id)}
            aria-label={`Remove highlight: ${annotation.text}`}
            className="rounded border border-[var(--ep-border)] px-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
          >
            Remove
          </button>
        </li>
      ))}
    </ul>
  );
}
