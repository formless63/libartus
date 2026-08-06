import type { Relocation } from "@libartus/engine";

export interface RelocationDisplayProps {
  readonly relocation: Relocation | null;
}

/** Current position readout, driven by the engine host's `relocate` event. */
export function RelocationDisplay({ relocation }: RelocationDisplayProps) {
  if (!relocation) {
    return (
      <span className="text-sm text-[var(--ep-muted)]" aria-live="polite">
        —
      </span>
    );
  }
  const percent = Math.round(relocation.fraction * 100);
  const pageInfo =
    relocation.page !== undefined ? ` · page ${relocation.page}` : "";
  return (
    <span className="text-sm text-[var(--ep-muted)]" aria-live="polite">
      {percent}%{pageInfo} · section {relocation.section.current + 1}/
      {relocation.section.total}
    </span>
  );
}
