/**
 * Virtualized cover grid (SPEC §8, M2-8). One `@tanstack/react-virtual`
 * virtualizer windows over a flat row list (section headers + fixed-width cover
 * rows from {@link buildLibraryRows}), so the DOM stays small at 5k+ entries
 * (SPEC §12 perf floor).
 *
 * Accessibility floor (§8): the scroll region is `role="grid"` with an
 * accessible name; cover rows are `role="row"` of `role="gridcell"` buttons;
 * a roving-tabindex model drives arrow/Home/End keyboard navigation with a
 * single tab stop; focus-visible outlines come from the `.focus-visible`
 * styles the buttons carry.
 */

// biome-ignore-all lint/a11y/useSemanticElements: the ARIA grid/row/gridcell
// pattern is intentional here — a transform-positioned virtualized grid cannot
// be expressed as a native <table>/<tr>/<td>, which is what this rule suggests.

import { useVirtualizer } from "@tanstack/react-virtual";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CoverCache } from "../covers/coverCache.js";
import { CoverImage } from "./CoverImage.js";
import { buildLibraryRows, type LibraryRow } from "./sections.js";
import type { LibraryItem } from "./types.js";

/** Smallest cover cell before we drop a column, used to derive column count. */
const MIN_CELL_WIDTH = 168;
const HEADER_HEIGHT = 48;
const COVER_ROW_HEIGHT = 248;
const FALLBACK_COLUMNS = 2;

export interface LibraryGridProps {
  readonly items: readonly LibraryItem[];
  /** Group into per-series sections with headings. */
  readonly groupBySeries?: boolean;
  /** Open a book (grid never routes; the app decides). */
  readonly onOpenBook: (item: LibraryItem) => void;
  /** Optional cover source; cells fall back to placeholders without it. */
  readonly coverCache?: CoverCache;
  /** Accessible name for the grid. Default `"Library"`. */
  readonly ariaLabel?: string;
  /** Shown when there are no items. */
  readonly emptyLabel?: string;
  /**
   * Force a fixed column count (test seam — production measures the container).
   */
  readonly columns?: number;
}

/** Ordered flat list of every cover item, matching on-screen reading order. */
function flattenCoverItems(rows: readonly LibraryRow[]): LibraryItem[] {
  const out: LibraryItem[] = [];
  for (const row of rows) {
    if (row.kind === "covers") out.push(...row.items);
  }
  return out;
}

export function LibraryGrid({
  items,
  groupBySeries = false,
  onOpenBook,
  coverCache,
  ariaLabel = "Library",
  emptyLabel = "No books yet.",
  columns: columnsOverride,
}: LibraryGridProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const cellRefs = useRef(new Map<string, HTMLButtonElement>());
  const [measuredColumns, setMeasuredColumns] = useState(FALLBACK_COLUMNS);
  const [activeId, setActiveId] = useState<string | null>(null);

  // Derive columns from the measured width unless the caller pins them.
  useEffect(() => {
    if (columnsOverride !== undefined) return;
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const width = el.clientWidth;
      if (width > 0) {
        setMeasuredColumns(Math.max(1, Math.floor(width / MIN_CELL_WIDTH)));
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [columnsOverride]);

  const columns = columnsOverride ?? measuredColumns;

  const rows = useMemo(
    () => buildLibraryRows(items, { columns, groupBySeries }),
    [items, columns, groupBySeries],
  );
  const coverItems = useMemo(() => flattenCoverItems(rows), [rows]);

  // Map an item id to the virtual row it lives in, for scroll-into-view on
  // keyboard navigation.
  const rowIndexById = useMemo(() => {
    const map = new Map<string, number>();
    rows.forEach((row, index) => {
      if (row.kind === "covers") {
        for (const item of row.items) map.set(item.id, index);
      }
    });
    return map;
  }, [rows]);

  // Keep a valid roving-tabindex target as the list changes.
  useEffect(() => {
    if (coverItems.length === 0) {
      setActiveId(null);
      return;
    }
    setActiveId((prev) =>
      prev && rowIndexById.has(prev) ? prev : (coverItems[0]?.id ?? null),
    );
  }, [coverItems, rowIndexById]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) =>
      rows[index]?.kind === "header" ? HEADER_HEIGHT : COVER_ROW_HEIGHT,
    overscan: 4,
  });

  // After activeId changes via the keyboard, focus its cell (scrolling the row
  // into view first so the virtualizer has rendered it).
  const pendingFocus = useRef(false);
  useLayoutEffect(() => {
    if (!pendingFocus.current || !activeId) return;
    const rowIndex = rowIndexById.get(activeId);
    if (rowIndex !== undefined) virtualizer.scrollToIndex(rowIndex);
    const el = cellRefs.current.get(activeId);
    if (el) {
      el.focus();
      pendingFocus.current = false;
    }
  }, [activeId, rowIndexById, virtualizer]);

  const moveActive = useCallback(
    (delta: number) => {
      if (coverItems.length === 0) return;
      const currentIndex = activeId
        ? coverItems.findIndex((i) => i.id === activeId)
        : 0;
      const nextIndex = Math.min(
        coverItems.length - 1,
        Math.max(0, (currentIndex < 0 ? 0 : currentIndex) + delta),
      );
      const nextId = coverItems[nextIndex]?.id;
      if (nextId) {
        pendingFocus.current = true;
        setActiveId(nextId);
      }
    },
    [activeId, coverItems],
  );

  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      switch (event.key) {
        case "ArrowRight":
          event.preventDefault();
          moveActive(1);
          break;
        case "ArrowLeft":
          event.preventDefault();
          moveActive(-1);
          break;
        case "ArrowDown":
          event.preventDefault();
          moveActive(columns);
          break;
        case "ArrowUp":
          event.preventDefault();
          moveActive(-columns);
          break;
        case "Home":
          event.preventDefault();
          moveActive(-coverItems.length);
          break;
        case "End":
          event.preventDefault();
          moveActive(coverItems.length);
          break;
        default:
          break;
      }
    },
    [moveActive, columns, coverItems.length],
  );

  if (items.length === 0) {
    return (
      <p role="status" className="p-8 text-[var(--ep-muted)]">
        {emptyLabel}
      </p>
    );
  }

  const virtualRows = virtualizer.getVirtualItems();

  return (
    <div
      role="grid"
      ref={scrollRef}
      aria-label={ariaLabel}
      aria-rowcount={rows.length}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="h-full overflow-auto outline-none"
    >
      <div
        style={{
          height: `${virtualizer.getTotalSize()}px`,
          position: "relative",
          width: "100%",
        }}
      >
        {virtualRows.map((virtualRow) => {
          const row = rows[virtualRow.index];
          if (!row) return null;
          const style: CSSProperties = {
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
            height: `${virtualRow.size}px`,
            transform: `translateY(${virtualRow.start}px)`,
          };
          if (row.kind === "header") {
            return (
              <div key={row.key} role="presentation" style={style}>
                <h2 className="flex items-baseline gap-2 px-3 pt-4 pb-2 text-sm font-semibold text-[var(--ep-fg)]">
                  {row.label}
                  <span className="text-[var(--ep-muted)] font-normal">
                    {row.count}
                  </span>
                </h2>
              </div>
            );
          }
          return (
            <div
              key={row.key}
              role="row"
              // Focus lives on the cell buttons via a roving tabindex, not the
              // row; -1 keeps the row programmatically focusable without a stop.
              tabIndex={-1}
              style={{
                ...style,
                display: "grid",
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              }}
              className="gap-3 px-3"
            >
              <RowCells
                items={row.items}
                activeId={activeId}
                cache={coverCache}
                cellRefs={cellRefs.current}
                onOpenBook={onOpenBook}
                onActivate={setActiveId}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface RowCellsProps {
  readonly items: readonly LibraryItem[];
  readonly activeId: string | null;
  readonly cache?: CoverCache;
  readonly cellRefs: Map<string, HTMLButtonElement>;
  readonly onOpenBook: (item: LibraryItem) => void;
  readonly onActivate: (id: string) => void;
}

function RowCells({
  items,
  activeId,
  cache,
  cellRefs,
  onOpenBook,
  onActivate,
}: RowCellsProps) {
  return (
    <>
      {items.map((item) => {
        const isActive = item.id === activeId;
        const authors = item.authors.join(", ");
        return (
          <div key={item.id} role="gridcell" tabIndex={-1}>
            <button
              type="button"
              // Roving tabindex: exactly one cell is in the tab order.
              tabIndex={isActive ? 0 : -1}
              ref={(el) => {
                if (el) cellRefs.set(item.id, el);
                else cellRefs.delete(item.id);
              }}
              onFocus={() => onActivate(item.id)}
              onClick={() => onOpenBook(item)}
              aria-label={authors ? `${item.title} by ${authors}` : item.title}
              className="flex w-full flex-col gap-1 rounded p-1 text-left focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
            >
              <span className="aspect-[2/3] w-full overflow-hidden rounded border border-[var(--ep-border)]">
                <CoverImage item={item} cache={cache} />
              </span>
              <span className="truncate text-sm font-medium text-[var(--ep-fg)]">
                {item.title}
              </span>
              {authors && (
                <span className="truncate text-xs text-[var(--ep-muted)]">
                  {authors}
                </span>
              )}
            </button>
          </div>
        );
      })}
    </>
  );
}
