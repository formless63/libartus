/**
 * Storage-screen data (M2-11, SPEC §8: "storage screen listing downloaded files
 * with size + delete").
 *
 * `@endpaper/data` has no "all files" query (files are addressed per book), so
 * we compose the listing from `listBooks` + `listFilesByBook`. Deleting a file
 * removes the OPFS blob first, then the rows (deleting the book cascades its
 * `files`), so no orphan bytes are left behind. Pure orchestration over injected
 * db + {@link FileStore}, unit-tested without OPFS.
 */

import type { Book, Database } from "@endpaper/data";
import { deleteBook, listBooks, listFilesByBook } from "@endpaper/data";
import type { FileStore } from "./fileStore.js";

/** A downloaded book plus its stored-file metadata (one row per file). */
export interface StoredFile {
  readonly bookId: string;
  readonly title: string;
  readonly fileId: string;
  readonly path: string;
  readonly bytes: number;
  readonly mime: string;
  readonly downloadedAt: number | null;
}

/** List every downloaded file across the library, newest book first. */
export async function listStoredFiles(db: Database): Promise<StoredFile[]> {
  const books: Book[] = await listBooks(db, { sort: "added", order: "desc" });
  const out: StoredFile[] = [];
  for (const book of books) {
    const files = await listFilesByBook(db, book.id);
    for (const file of files) {
      out.push({
        bookId: book.id,
        title: book.title,
        fileId: file.id,
        path: file.path,
        bytes: file.bytes,
        mime: book.mime,
        downloadedAt: file.downloadedAt,
      });
    }
  }
  return out;
}

/**
 * Delete a downloaded book: remove its OPFS blob(s), then the book row (its
 * `files` rows cascade). Idempotent — missing blobs/rows are no-ops.
 */
export async function deleteStoredBook(
  db: Database,
  store: FileStore,
  bookId: string,
): Promise<void> {
  const files = await listFilesByBook(db, bookId);
  for (const file of files) {
    await store.delete(file.path);
  }
  await deleteBook(db, bookId);
}

/** Human-readable byte size for the storage list (base-1024). */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}
