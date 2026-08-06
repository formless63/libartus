/**
 * `books` CRUD + the library list query (SPEC §7.1, §8). Consumed by the
 * library grid (M2-7) and the Kavita/Komga adapters (M2-5).
 */

import { and, asc, desc, eq, like, or, type SQL } from "drizzle-orm";
import type { Database } from "../exec/drizzle.js";
import { books } from "../schema.js";
import type { Book, ListBooksOptions, NewBook } from "../types.js";

/** Insert a book, or update it in place when the id already exists. */
export async function upsertBook(db: Database, book: NewBook): Promise<void> {
  const { id, ...rest } = book;
  await db
    .insert(books)
    .values(book)
    .onConflictDoUpdate({ target: books.id, set: rest });
}

export async function getBook(
  db: Database,
  id: string,
): Promise<Book | undefined> {
  return db.select().from(books).where(eq(books.id, id)).get();
}

/**
 * Library listing with the SPEC §8 sort/filter controls. `filter` is a
 * case-insensitive substring over title / series / authors. `authors` is JSON,
 * so the filter matches its serialised form — good enough for "type to
 * narrow"; structured author search is a non-goal here.
 */
export async function listBooks(
  db: Database,
  options: ListBooksOptions = {},
): Promise<Book[]> {
  const clauses: SQL[] = [];
  if (options.sourceId !== undefined) {
    clauses.push(eq(books.sourceId, options.sourceId));
  }
  if (options.series !== undefined) {
    clauses.push(eq(books.series, options.series));
  }
  if (options.filter) {
    const needle = `%${options.filter}%`;
    const match = or(
      like(books.title, needle),
      like(books.series, needle),
      like(books.authors, needle),
    );
    if (match) clauses.push(match);
  }

  const sort = options.sort ?? "added";
  const order = options.order ?? (sort === "added" ? "desc" : "asc");
  const column =
    sort === "title"
      ? books.title
      : sort === "author"
        ? books.authors
        : sort === "seriesIndex"
          ? books.seriesIndex
          : books.addedAt;
  const direction = order === "desc" ? desc : asc;

  // `.$dynamic()` keeps the builder type stable across the conditional
  // `.limit()`/`.offset()` reassignments below.
  let query = db
    .select()
    .from(books)
    .where(clauses.length > 0 ? and(...clauses) : undefined)
    .orderBy(direction(column))
    .$dynamic();
  if (options.limit !== undefined) query = query.limit(options.limit);
  if (options.offset !== undefined) query = query.offset(options.offset);
  return query.all();
}

export async function deleteBook(db: Database, id: string): Promise<void> {
  await db.delete(books).where(eq(books.id, id));
}
