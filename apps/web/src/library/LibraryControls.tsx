/**
 * Library sort / filter / grouping controls (SPEC §8). Presentational and
 * controlled — all state lives in `LibraryScreen` (and thus in the query key),
 * so this is trivially testable and reused wherever a book list needs the same
 * knobs.
 */

import type { BookSort, SortOrder } from "@libartus/data";
import { useId } from "react";

export interface LibraryControlsProps {
  readonly filter: string;
  readonly sort: BookSort;
  readonly order: SortOrder;
  readonly groupBySeries: boolean;
  readonly onFilterChange: (value: string) => void;
  readonly onSortChange: (value: BookSort) => void;
  readonly onOrderChange: (value: SortOrder) => void;
  readonly onGroupChange: (value: boolean) => void;
}

const SORT_OPTIONS: readonly { value: BookSort; label: string }[] = [
  { value: "title", label: "Title" },
  { value: "author", label: "Author" },
  { value: "added", label: "Recently added" },
  { value: "seriesIndex", label: "Series order" },
];

export function LibraryControls({
  filter,
  sort,
  order,
  groupBySeries,
  onFilterChange,
  onSortChange,
  onOrderChange,
  onGroupChange,
}: LibraryControlsProps) {
  const filterId = useId();
  const sortId = useId();

  return (
    <div className="flex flex-wrap items-end gap-3 p-3">
      <div className="flex flex-col gap-1">
        <label htmlFor={filterId} className="text-xs text-[var(--ep-muted)]">
          Filter
        </label>
        <input
          id={filterId}
          type="search"
          value={filter}
          placeholder="Title, author, series…"
          onChange={(e) => onFilterChange(e.target.value)}
          className="rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
        />
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor={sortId} className="text-xs text-[var(--ep-muted)]">
          Sort by
        </label>
        <select
          id={sortId}
          value={sort}
          onChange={(e) => onSortChange(e.target.value as BookSort)}
          className="rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
        >
          {SORT_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      <button
        type="button"
        onClick={() => onOrderChange(order === "asc" ? "desc" : "asc")}
        aria-label={`Sort direction: ${order === "asc" ? "ascending" : "descending"}`}
        className="rounded border border-[var(--ep-border)] px-3 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
      >
        {order === "asc" ? "Ascending ↑" : "Descending ↓"}
      </button>

      <label className="flex items-center gap-2 py-1">
        <input
          type="checkbox"
          checked={groupBySeries}
          onChange={(e) => onGroupChange(e.target.checked)}
          className="focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
        />
        <span className="text-sm">Group by series</span>
      </label>
    </div>
  );
}
