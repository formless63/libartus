/**
 * Download an acquisition into the library (M2-10 + M2-11, SPEC §8/§6.1/§7.1).
 *
 * The end-to-end target: an `Entry.acquisition` from a connectors `Catalog` →
 * bytes streamed via the web `HttpClient` → written to OPFS (a `files.path`) →
 * `files` + `books` rows persisted → the book shows up in the library (M2-8) and
 * opens in the reader. A `download_queue` row tracks the job (M2-11); live
 * progress is emitted through `onProgress` for the UI. Background/resumable
 * downloads are M5; this is the accepted foreground path.
 *
 * Fully dependency-injected (store / download / hashing / clock / id) so the
 * persistence flow is unit-tested without OPFS or network. Book-server bytes are
 * fetched only through the injected `HttpClient` — the §2 connectors boundary.
 */

import type { Acquisition, Entry, HttpClient } from "@endpaper/connectors";
import type { Database, NewBook, NewBookFile } from "@endpaper/data";
import {
  enqueueDownload,
  updateDownload,
  upsertBook,
  upsertFile,
} from "@endpaper/data";
import {
  fetchWithProgress,
  type ProgressFn,
} from "../downloads/fetchWithProgress.js";
import { type FileStore, sha256Hex } from "../storage/fileStore.js";

/** MIME → file extension for the OPFS key (cosmetic; the reader dispatches on MIME). */
const MIME_EXT: Readonly<Record<string, string>> = {
  "application/epub+zip": "epub",
  "application/pdf": "pdf",
  "application/vnd.comicbook+zip": "cbz",
  "application/x-cbz": "cbz",
  "application/x-mobipocket-ebook": "mobi",
  "application/vnd.amazon.mobi8-ebook": "azw3",
  "application/x-fictionbook+xml": "fb2",
};

function extForMime(mime: string): string {
  return MIME_EXT[mime] ?? "bin";
}

/**
 * Deterministic book id per (source, entry) so a re-download replaces rather
 * than duplicating (upsert keys on this, and it matches the schema's
 * `(sourceId, externalId)` uniqueness).
 */
export function bookIdFor(sourceId: string, entryId: string): string {
  return `${sourceId}:${entryId}`;
}

export interface DownloadBookInput {
  readonly source: { readonly id: string };
  readonly entry: Entry;
  readonly acquisition: Acquisition;
}

export interface DownloadBookDeps {
  readonly db: Database;
  readonly http: HttpClient;
  readonly store: FileStore;
  /** Byte fetcher; default streams via {@link fetchWithProgress}. */
  readonly download?: (
    http: HttpClient,
    url: string,
    onProgress?: ProgressFn,
  ) => Promise<Blob>;
  readonly sha256?: (blob: Blob) => Promise<string>;
  readonly now?: () => number;
  readonly uuid?: () => string;
  /** Live progress for the UI (separate from the persisted queue row). */
  readonly onProgress?: ProgressFn;
}

export interface DownloadBookResult {
  readonly bookId: string;
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

export async function downloadBook(
  input: DownloadBookInput,
  deps: DownloadBookDeps,
): Promise<DownloadBookResult> {
  if (input.acquisition.type !== "download") {
    // stream-pages (OPDS-PSE) is M4; this path is whole-file only.
    throw new Error(
      `Cannot download acquisition of type "${input.acquisition.type}"`,
    );
  }

  const download = deps.download ?? fetchWithProgress;
  const sha256 = deps.sha256 ?? sha256Hex;
  const now = deps.now ?? Date.now;
  const uuid = deps.uuid ?? (() => crypto.randomUUID());

  const { source, entry, acquisition } = input;
  const bookId = bookIdFor(source.id, entry.id);
  const downloadId = uuid();
  const startedAt = now();

  // download_queue row (M2-11). Live per-chunk progress goes to the UI via
  // onProgress; the row is settled at terminal states to bound DB writes.
  await enqueueDownload(deps.db, {
    id: downloadId,
    bookId,
    acquisitionUrl: acquisition.url,
    state: "downloading",
    bytesDone: 0,
    createdAt: startedAt,
    updatedAt: startedAt,
  });

  try {
    let total: number | undefined;
    const blob = await download(deps.http, acquisition.url, (p) => {
      total = p.total;
      deps.onProgress?.(p);
    });

    const digest = await sha256(blob);
    const path = `books/${encodeURIComponent(bookId)}.${extForMime(
      acquisition.mime,
    )}`;
    await deps.store.write(path, blob);

    const finishedAt = now();
    const book: NewBook = {
      id: bookId,
      sourceId: source.id,
      externalId: entry.id,
      title: entry.title,
      authors: entry.authors,
      series: entry.series ?? null,
      seriesIndex: entry.seriesIndex ?? null,
      mime: acquisition.mime,
      coverPath: entry.coverUrl ?? null,
      addedAt: finishedAt,
    };
    const file: NewBookFile = {
      id: `${bookId}:file`,
      bookId,
      path,
      bytes: blob.size,
      sha256: digest,
      downloadedAt: finishedAt,
    };
    await upsertBook(deps.db, book);
    await upsertFile(deps.db, file);

    await updateDownload(deps.db, downloadId, {
      state: "done",
      bytesDone: blob.size,
      bytesTotal: total ?? blob.size,
    });

    return { bookId, path, bytes: blob.size, sha256: digest };
  } catch (cause) {
    await updateDownload(deps.db, downloadId, {
      state: "error",
      error: cause instanceof Error ? cause.message : String(cause),
    });
    throw cause;
  }
}
