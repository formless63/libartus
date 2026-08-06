/**
 * `annotations` — highlights and bookmarks with tombstone soft-deletes and
 * last-write-wins sync (SPEC §7.1, §7.3). Consumed by the reader selection menu
 * (M2-11) and the sync client (M5).
 */

import { and, eq, isNull } from "drizzle-orm";
import type { Database } from "../exec/drizzle.js";
import { annotations } from "../schema.js";
import type {
  Annotation,
  ListAnnotationsOptions,
  NewAnnotation,
} from "../types.js";

/**
 * Insert an annotation, or update it in place when the id already exists —
 * last-write-wins on `updatedAt`. A stale write (older-or-equal than the stored
 * row) is a no-op, so out-of-order sync payloads never resurrect old text.
 */
export async function upsertAnnotation(
  db: Database,
  annotation: NewAnnotation,
): Promise<void> {
  const existing = await getAnnotation(db, annotation.id);
  if (
    existing &&
    annotation.updatedAt !== undefined &&
    existing.updatedAt >= annotation.updatedAt
  ) {
    return;
  }
  const { id, ...rest } = annotation;
  await db
    .insert(annotations)
    .values(annotation)
    .onConflictDoUpdate({ target: annotations.id, set: rest });
}

export async function getAnnotation(
  db: Database,
  id: string,
): Promise<Annotation | undefined> {
  return db.select().from(annotations).where(eq(annotations.id, id)).get();
}

/** List a book's annotations. Excludes tombstones unless `includeDeleted`. */
export async function listAnnotations(
  db: Database,
  bookId: string,
  options: ListAnnotationsOptions = {},
): Promise<Annotation[]> {
  const where = options.includeDeleted
    ? eq(annotations.bookId, bookId)
    : and(eq(annotations.bookId, bookId), isNull(annotations.deletedAt));
  return db.select().from(annotations).where(where).all();
}

/**
 * Soft-delete: stamp `deletedAt` (and bump `updatedAt`) so the deletion itself
 * replicates as a tombstone (SPEC §7.3). Row is retained, not removed.
 */
export async function softDeleteAnnotation(
  db: Database,
  id: string,
  at: number = Date.now(),
): Promise<void> {
  await db
    .update(annotations)
    .set({ deletedAt: at, updatedAt: at })
    .where(eq(annotations.id, id));
}
