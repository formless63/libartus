/**
 * Common connector model — SPEC §6.1.
 *
 * The single shape every connector maps onto: OPDS 1.2 (Atom), OPDS 2.0 (JSON),
 * Kavita, Komga, and the Gutenberg / Standard Ebooks presets all produce these
 * types. The UI browse/download layer (M2-10) consumes only this model, never a
 * connector-specific one — so field names here are normative per §6.1.
 *
 * Pure data shapes; no parsing, no I/O, no framework imports.
 */

/** How accurately a source can report and accept reading progress (SPEC §6.1). */
export type ProgressCapability = "none" | "fraction" | "page-accurate";

/** Kinds of source a connector can front (SPEC §6). */
export type SourceKind =
  | "opds" // OPDS 1.2 (Atom) or 2.0 (JSON), auto-detected by content-type
  | "kavita"
  | "komga"
  | "gutenberg" // preset OPDS over gutenberg.org (§6.7)
  | "standard-ebooks"; // preset OPDS over standardebooks.org (§6.8)

/**
 * A single obtainable form of a publication (SPEC §6.1).
 * - `download`  — a whole-file acquisition (EPUB/PDF/CBZ/…).
 * - `stream-pages` — an OPDS-PSE / native page-streaming endpoint (§6.4, M4);
 *   we carry the typed shape now but do not implement PSE streaming yet.
 */
export interface Acquisition {
  type: "download" | "stream-pages";
  /** MIME type of the delivered file (download) or page images (stream-pages). */
  mime: string;
  /** Acquisition URL. For `stream-pages` this may be a `{pageNumber}` template (§6.4). */
  url: string;
  /** Page count for a `stream-pages` acquisition (OPDS-PSE `pse:count`), when known. */
  pseCount?: number;
  /**
   * Last page the server reports as read (OPDS-PSE `pse:lastRead`, v1.2), when
   * advertised. 0-based, matching the `{pageNumber}` template (§6.4).
   */
  pseLastRead?: number;
}

/** A publication (book/comic) in the common model (SPEC §6.1). */
export interface Entry {
  id: string;
  title: string;
  /** Author display names, in feed order. Empty when the source gives none. */
  authors: string[];
  /** Series name, when the source exposes series metadata. */
  series?: string;
  /** Position within `series` (may be fractional, e.g. 1.5), when known. */
  seriesIndex?: number;
  coverUrl?: string;
  acquisitions: Acquisition[];
}

/** A navigation link to a sub-catalog (OPDS navigation entry / feed nav). */
export interface NavLink {
  title: string;
  href: string;
  rel?: string;
  type?: string;
}

/** Paging links across a catalog (SPEC §6.2 `rel="next"`, and friends). */
export interface Pagination {
  self?: string;
  first?: string;
  prev?: string;
  next?: string;
  last?: string;
}

/**
 * One browse/search result page in the common model (SPEC §6.1).
 * `entries` are publications; `navigation` are links to further sub-catalogs.
 */
export interface Catalog {
  id?: string;
  title?: string;
  entries: Entry[];
  navigation: NavLink[];
  pagination: Pagination;
  /** Href of a search descriptor / templated search endpoint, when advertised. */
  searchUrl?: string;
}

/** A configured source a connector operates against (SPEC §6.1, §7.1). */
export interface Source {
  id: string;
  kind: SourceKind;
  baseUrl: string;
  name?: string;
  /** Best progress fidelity this kind of source supports. */
  progress: ProgressCapability;
}
