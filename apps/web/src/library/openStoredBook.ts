/**
 * Resolve a library book's bytes into a `File` for the reader (M2-10, SPEC §8).
 *
 * The library grid hands back a book id; the reader (`createEngine`) wants a
 * `File` + MIME. This reads the `books`/`files` rows and pulls the stored bytes
 * from OPFS (via the injected {@link FileStore}), reconstructing a named `File`
 * so the exact same reader path serves downloaded and side-loaded books. Pure
 * orchestration over injected repo/db + store, so it is unit-tested without OPFS.
 */

import type { Database } from "@libartus/data";
import { getBook, listFilesByBook } from "@libartus/data";
import type { FileStore } from "../storage/fileStore.js";

/** Extension for a filename from a MIME (cosmetic; reader dispatches on MIME). */
const MIME_EXT: Readonly<Record<string, string>> = {
  "application/epub+zip": "epub",
  "application/pdf": "pdf",
  "application/vnd.comicbook+zip": "cbz",
  "application/x-mobipocket-ebook": "mobi",
  "application/vnd.amazon.mobi8-ebook": "azw3",
  "application/x-fictionbook+xml": "fb2",
};

export interface OpenStoredBook {
  readonly file: File;
  readonly mime: string;
}

/** Sanitize a title into a safe-ish filename stem. */
function fileStem(title: string): string {
  return title.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "book";
}

/**
 * Load a stored book by id. Returns `undefined` when the book, its file row, or
 * the OPFS bytes are missing (e.g. a metadata-only row, or storage cleared).
 */
export async function openStoredBook(
  db: Database,
  store: FileStore,
  bookId: string,
): Promise<OpenStoredBook | undefined> {
  const book = await getBook(db, bookId);
  if (!book) return undefined;
  const [fileRow] = await listFilesByBook(db, bookId);
  if (!fileRow) return undefined;
  const blob = await store.read(fileRow.path);
  if (!blob) return undefined;

  const ext = MIME_EXT[book.mime] ?? "bin";
  const file = new File([blob], `${fileStem(book.title)}.${ext}`, {
    type: book.mime,
  });
  return { file, mime: book.mime };
}
