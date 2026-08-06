/**
 * Libartus data schema (SPEC §7.1).
 *
 * One Drizzle schema drives both the device DB and the server DB — the tables
 * that overlap are identical, so the same migrations and repositories run over
 * every {@link SqlExec} driver (native sqlite / OPFS / better-sqlite3).
 *
 * Conventions:
 * - DB column names are snake_case; TS keys are camelCase.
 * - Timestamps are epoch milliseconds stored as INTEGER (`Date.now()`), so
 *   last-write-wins comparisons are plain numeric `>=` (SPEC §7.3).
 * - JSON columns use Drizzle's `text({ mode: "json" })` with a `$type<>()` so
 *   callers get typed values without hand-rolled (de)serialisation.
 * - No secret is ever stored: `sources.authRef` is an opaque secure-store *key
 *   name*, resolved by the platform keychain at call time (SPEC §10.2).
 */

import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

/** Book server kinds Libartus can attach (SPEC §6). */
export type SourceKind = "kavita" | "komga" | "opds";

/** Annotation kinds (SPEC §7.1). */
export type AnnotationType = "highlight" | "bookmark";

/** Lifecycle of a queued download (SPEC §7.1 `download_queue.state`). */
export type DownloadState =
  | "queued"
  | "downloading"
  | "paused"
  | "done"
  | "error";

/**
 * An opaque reader locator. The engine owns its exact shape (foliate CFI /
 * pdf.js page+offset); the data layer only persists it as JSON, so it is
 * deliberately typed as an open record to avoid importing `packages/engine`
 * (SPEC §2 dependency rule).
 */
export type LocatorJson = Record<string, unknown>;

/** A detected panel rect, normalised to the source image (matches engine `PanelRect`). */
export interface PanelRectJson {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Configured book servers. `authRef` names a secure-store entry — never the
 * credential itself. `allowHttp` / `allowRemoteImages` gate the security
 * escape hatches in SPEC §10.
 */
export const sources = sqliteTable("sources", {
  id: text("id").primaryKey(),
  kind: text("kind").$type<SourceKind>().notNull(),
  baseUrl: text("base_url").notNull(),
  name: text("name").notNull(),
  /** Secure-store key name; the secret lives in the platform keychain, not here. */
  authRef: text("auth_ref"),
  allowHttp: integer("allow_http", { mode: "boolean" })
    .notNull()
    .default(false),
  allowRemoteImages: integer("allow_remote_images", { mode: "boolean" })
    .notNull()
    .default(false),
  createdAt: integer("created_at").notNull(),
});

/** Books, whether pulled from a source or side-loaded locally (`sourceId` null). */
export const books = sqliteTable(
  "books",
  {
    id: text("id").primaryKey(),
    sourceId: text("source_id").references(() => sources.id, {
      onDelete: "set null",
    }),
    externalId: text("external_id"),
    title: text("title").notNull(),
    authors: text("authors", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default([]),
    series: text("series"),
    seriesIndex: real("series_index"),
    mime: text("mime").notNull(),
    coverPath: text("cover_path"),
    addedAt: integer("added_at").notNull(),
  },
  (t) => [
    index("books_source_idx").on(t.sourceId),
    index("books_series_idx").on(t.series),
    index("books_title_idx").on(t.title),
    index("books_added_idx").on(t.addedAt),
    // A source item is imported at most once.
    uniqueIndex("books_source_external_idx").on(t.sourceId, t.externalId),
  ],
);

/**
 * Downloaded file bytes for a book. `path` is a filesystem path (native) or an
 * OPFS key (web). Both `sha256` (full digest, positions `bookKey`) and
 * `partialMd5` (KOReader partial-MD5 alias) are stored so the sync surfaces in
 * SPEC §7.3 address the same file.
 */
export const files = sqliteTable(
  "files",
  {
    id: text("id").primaryKey(),
    bookId: text("book_id")
      .notNull()
      .references(() => books.id, { onDelete: "cascade" }),
    /** Filesystem path (native) or OPFS key (web). */
    path: text("path").notNull(),
    bytes: integer("bytes").notNull(),
    sha256: text("sha256").notNull(),
    /** KOReader partial-MD5 digest; nullable until computed (SPEC §7.3). */
    partialMd5: text("partial_md5"),
    downloadedAt: integer("downloaded_at"),
  },
  (t) => [
    index("files_book_idx").on(t.bookId),
    uniqueIndex("files_sha256_idx").on(t.sha256),
  ],
);

/**
 * Per-device reading position. One row per `(bookId, device)`; sync resolves
 * conflicts last-write-wins on `updatedAt` (SPEC §7.3).
 */
export const positions = sqliteTable(
  "positions",
  {
    bookId: text("book_id").notNull(),
    device: text("device").notNull(),
    locator: text("locator", { mode: "json" }).$type<LocatorJson>().notNull(),
    fraction: real("fraction").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.bookId, t.device] })],
);

/**
 * Highlights and bookmarks. Soft-deleted via `deletedAt` tombstones so the
 * deletion itself replicates (SPEC §7.3). Anchored by an EPUB `cfiRange` or a
 * generic `locator` (PDF / reflowable fallback).
 */
export const annotations = sqliteTable(
  "annotations",
  {
    id: text("id").primaryKey(),
    bookId: text("book_id").notNull(),
    type: text("type").$type<AnnotationType>().notNull(),
    cfiRange: text("cfi_range"),
    locator: text("locator", { mode: "json" }).$type<LocatorJson>(),
    color: text("color"),
    note: text("note"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    deletedAt: integer("deleted_at"),
  },
  (t) => [index("annotations_book_idx").on(t.bookId)],
);

/**
 * Panelizer results keyed by `(imageHash, algoVersion)` (SPEC §7.1, parking-lot
 * P-5). The engine computes the key as `sha256(imageBytes):ALGO_VERSION`; store
 * the hex digest in `imageHash` and the integer `ALGO_VERSION` in `algoVersion`
 * so a bump in the algorithm invalidates the cache without a wipe.
 */
export const panelCache = sqliteTable(
  "panel_cache",
  {
    imageHash: text("image_hash").notNull(),
    algoVersion: integer("algo_version").notNull(),
    rects: text("rects", { mode: "json" }).$type<PanelRectJson[]>().notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.imageHash, t.algoVersion] })],
);

/** Pending / in-flight background downloads (SPEC §7.1). */
export const downloadQueue = sqliteTable(
  "download_queue",
  {
    id: text("id").primaryKey(),
    bookId: text("book_id").notNull(),
    acquisitionUrl: text("acquisition_url").notNull(),
    state: text("state").$type<DownloadState>().notNull().default("queued"),
    bytesDone: integer("bytes_done").notNull().default(0),
    bytesTotal: integer("bytes_total"),
    error: text("error"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    index("download_queue_book_idx").on(t.bookId),
    index("download_queue_state_idx").on(t.state),
  ],
);

/** Free-form key/value app settings; `value` is arbitrary JSON (SPEC §7.1). */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }).$type<unknown>().notNull(),
});

/** The full schema object, handed to `drizzle(..., { schema })`. */
export const schema = {
  sources,
  books,
  files,
  positions,
  annotations,
  panelCache,
  downloadQueue,
  settings,
};

// `sql` is re-exported so the migration runner can build raw statements without
// a second drizzle-orm import path.
export { sql };
