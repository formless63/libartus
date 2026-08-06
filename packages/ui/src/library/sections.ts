/**
 * Pure layout logic for the virtualized library grid (SPEC §8: "sections by
 * series when metadata present"). Given the already-sorted/filtered items, this
 * flattens them into a list of *rows* — section headers and fixed-width cover
 * rows — that a single virtualizer can measure and window over. Kept pure and
 * framework-free so it is trivially unit-testable and reused by any shell.
 */

import type { LibraryItem } from "./types.js";

/** A section-heading row (one series). */
export interface HeaderRow {
  readonly kind: "header";
  /** Stable key for React / virtualizer measurement. */
  readonly key: string;
  /** Series name, or the standalone-bucket label. */
  readonly label: string;
  /** How many items sit under this header (for `aria-*` / display). */
  readonly count: number;
}

/** A row of up to `columns` cover cells. */
export interface CoverRow {
  readonly kind: "covers";
  readonly key: string;
  readonly items: readonly LibraryItem[];
}

export type LibraryRow = HeaderRow | CoverRow;

export interface BuildRowsOptions {
  /** Cover cells per row (from the measured container width). */
  readonly columns: number;
  /** Group into per-series sections with headers. */
  readonly groupBySeries: boolean;
  /** Header label for items with no series. Default `"Standalone"`. */
  readonly standaloneLabel?: string;
}

/** Split `items` into rows of at most `columns`, tagged with `keyPrefix`. */
function chunkIntoCoverRows(
  items: readonly LibraryItem[],
  columns: number,
  keyPrefix: string,
): CoverRow[] {
  const rows: CoverRow[] = [];
  for (let i = 0; i < items.length; i += columns) {
    const slice = items.slice(i, i + columns);
    rows.push({
      kind: "covers",
      key: `${keyPrefix}:${slice[0]?.id ?? i}`,
      items: slice,
    });
  }
  return rows;
}

/**
 * Group items by series. Items with a non-empty `series` cluster under that
 * series (sorted by `seriesIndex` then title); everything else falls into the
 * standalone bucket, order preserved. Series sections come out alphabetically.
 */
export function groupBySeries(items: readonly LibraryItem[]): {
  readonly sections: readonly { series: string; items: LibraryItem[] }[];
  readonly standalone: readonly LibraryItem[];
} {
  const bySeries = new Map<string, LibraryItem[]>();
  const standalone: LibraryItem[] = [];
  for (const item of items) {
    const series = item.series?.trim();
    if (series) {
      const bucket = bySeries.get(series);
      if (bucket) bucket.push(item);
      else bySeries.set(series, [item]);
    } else {
      standalone.push(item);
    }
  }
  const sections = [...bySeries.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([series, sectionItems]) => ({
      series,
      items: sectionItems.slice().sort(compareWithinSeries),
    }));
  return { sections, standalone };
}

function compareWithinSeries(a: LibraryItem, b: LibraryItem): number {
  const ai = a.seriesIndex ?? Number.POSITIVE_INFINITY;
  const bi = b.seriesIndex ?? Number.POSITIVE_INFINITY;
  if (ai !== bi) return ai - bi;
  return a.title.localeCompare(b.title);
}

/**
 * Flatten items into virtualizer rows. With `groupBySeries` off, one ungrouped
 * run of cover rows. With it on, a header + cover rows per series, then the
 * standalone bucket under its own header (headers are omitted entirely when
 * nothing is grouped, so a series-less library reads as a plain grid).
 */
export function buildLibraryRows(
  items: readonly LibraryItem[],
  options: BuildRowsOptions,
): LibraryRow[] {
  const columns = Math.max(1, Math.floor(options.columns));
  if (!options.groupBySeries) {
    return chunkIntoCoverRows(items, columns, "all");
  }

  const { sections, standalone } = groupBySeries(items);
  const rows: LibraryRow[] = [];
  for (const section of sections) {
    rows.push({
      kind: "header",
      key: `h:${section.series}`,
      label: section.series,
      count: section.items.length,
    });
    rows.push(
      ...chunkIntoCoverRows(section.items, columns, `s:${section.series}`),
    );
  }
  if (standalone.length > 0) {
    // Only label the standalone bucket when it shares the view with real
    // sections; a wholly series-less library needs no header at all.
    if (sections.length > 0) {
      rows.push({
        kind: "header",
        key: "h:__standalone__",
        label: options.standaloneLabel ?? "Standalone",
        count: standalone.length,
      });
    }
    rows.push(...chunkIntoCoverRows(standalone, columns, "standalone"));
  }
  return rows;
}
