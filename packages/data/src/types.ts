/**
 * Domain types, inferred from the schema so the repository layer and its
 * consumers (UI, connectors, server) share one source of truth. `*Row` is what
 * a `SELECT` yields; `New*` is what an `INSERT` accepts (defaulted columns
 * optional).
 */

import type {
  annotations,
  books,
  downloadQueue,
  files,
  panelCache,
  positions,
  settings,
  sources,
} from "./schema.js";

export type Source = typeof sources.$inferSelect;
export type NewSource = typeof sources.$inferInsert;

export type Book = typeof books.$inferSelect;
export type NewBook = typeof books.$inferInsert;

export type BookFile = typeof files.$inferSelect;
export type NewBookFile = typeof files.$inferInsert;

export type Position = typeof positions.$inferSelect;
export type NewPosition = typeof positions.$inferInsert;

export type Annotation = typeof annotations.$inferSelect;
export type NewAnnotation = typeof annotations.$inferInsert;

export type PanelCacheEntry = typeof panelCache.$inferSelect;
export type NewPanelCacheEntry = typeof panelCache.$inferInsert;

export type DownloadItem = typeof downloadQueue.$inferSelect;
export type NewDownloadItem = typeof downloadQueue.$inferInsert;

export type Setting = typeof settings.$inferSelect;

export type {
  AnnotationType,
  DownloadState,
  LocatorJson,
  PanelRectJson,
  SourceKind,
} from "./schema.js";

/** Column the library grid can order by (SPEC §8). */
export type BookSort = "title" | "author" | "added" | "seriesIndex";

/** Sort direction. */
export type SortOrder = "asc" | "desc";

/** Query args for {@link listBooks}, mirroring the SPEC §8 library controls. */
export interface ListBooksOptions {
  /** Case-insensitive substring match over title, series and authors. */
  readonly filter?: string;
  /** Restrict to one configured source. */
  readonly sourceId?: string;
  /** Restrict to one series. */
  readonly series?: string;
  /** Order column. Default `"added"`. */
  readonly sort?: BookSort;
  /** Order direction. Default `"desc"` for `added`, else `"asc"`. */
  readonly order?: SortOrder;
  /** Page size. */
  readonly limit?: number;
  /** Page offset. */
  readonly offset?: number;
}

/** Query args for {@link listAnnotations}. */
export interface ListAnnotationsOptions {
  /** Include soft-deleted tombstones. Default `false`. */
  readonly includeDeleted?: boolean;
}
