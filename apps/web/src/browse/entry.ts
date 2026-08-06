/**
 * Browse-entry view helpers (M2-10, SPEC §6.1/§8) — pure, so the browse screen's
 * rendering decisions are unit-tested without React.
 *
 * A connectors `Entry` renders as a library-style cell, and its `acquisitions[]`
 * split into the whole-file downloads we can fetch now vs. the `stream-pages`
 * (OPDS-PSE) links that wait for M4.
 */

import type { Acquisition, Entry } from "@libartus/connectors";
import type { LibraryItem } from "@libartus/ui";

/** Adapt an `Entry` to the `LibraryItem` shape the cover grid/cell renders. */
export function entryToLibraryItem(entry: Entry): LibraryItem {
  return {
    id: entry.id,
    title: entry.title,
    authors: entry.authors,
    series: entry.series ?? null,
    seriesIndex: entry.seriesIndex ?? null,
    // Marker only — the browse cover comes from `entry.coverUrl` via the cache,
    // keyed by entry id (see BrowseScreen).
    coverPath: entry.coverUrl ?? null,
  };
}

/** The whole-file acquisitions on an entry (what M2-10 can download). */
export function downloadableAcquisitions(entry: Entry): Acquisition[] {
  return entry.acquisitions.filter((a) => a.type === "download");
}

/** The first downloadable acquisition, if any — the default download target. */
export function primaryAcquisition(entry: Entry): Acquisition | undefined {
  return downloadableAcquisitions(entry)[0];
}
