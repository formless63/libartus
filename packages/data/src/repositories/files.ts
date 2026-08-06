/**
 * `files` CRUD (SPEC §7.1). Consumed by the downloader (M2-8) and the reader
 * when resolving bytes for a book.
 */

import { eq } from "drizzle-orm";
import type { Database } from "../exec/drizzle.js";
import { files } from "../schema.js";
import type { BookFile, NewBookFile } from "../types.js";

/** Insert file bytes metadata, or update in place when the id already exists. */
export async function upsertFile(
  db: Database,
  file: NewBookFile,
): Promise<void> {
  const { id, ...rest } = file;
  await db
    .insert(files)
    .values(file)
    .onConflictDoUpdate({ target: files.id, set: rest });
}

export async function getFile(
  db: Database,
  id: string,
): Promise<BookFile | undefined> {
  return db.select().from(files).where(eq(files.id, id)).get();
}

export async function listFilesByBook(
  db: Database,
  bookId: string,
): Promise<BookFile[]> {
  return db.select().from(files).where(eq(files.bookId, bookId)).all();
}

/** Look a file up by full-content digest — the positions/sync `bookKey`. */
export async function getFileBySha256(
  db: Database,
  sha256: string,
): Promise<BookFile | undefined> {
  return db.select().from(files).where(eq(files.sha256, sha256)).get();
}

export async function deleteFile(db: Database, id: string): Promise<void> {
  await db.delete(files).where(eq(files.id, id));
}
