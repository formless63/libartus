/**
 * Dev-only library seeding (M2-7). Browse/download (M2-10) isn't built yet, so
 * this populates the books table for development and for the M2-12 5k-entry perf
 * check. The generator is pure and parameterizable to any count (incl. 5000);
 * `seedBooks` inserts through the real books repository so it exercises the same
 * write path the connectors will.
 *
 * Deterministic output (fixed pseudo-titles, a rotating set of series) makes
 * runs reproducible and lets tests assert exact shapes. Not shipped to users —
 * callers gate it behind `import.meta.env.DEV`.
 */

import { type Database, type NewBook, upsertBook } from "@endpaper/data";

const ADJECTIVES = [
  "Silent",
  "Crimson",
  "Hidden",
  "Golden",
  "Distant",
  "Broken",
  "Endless",
  "Northern",
];
const NOUNS = [
  "Garden",
  "Empire",
  "Cipher",
  "Harbor",
  "Meridian",
  "Requiem",
  "Lantern",
  "Verdict",
];
const AUTHORS = [
  "A. Marlowe",
  "B. Okafor",
  "C. Nguyen",
  "D. Rossi",
  "E. Haddad",
  "F. Larsson",
];
/** Every Nth book joins a series, to exercise the grid's series sectioning. */
const SERIES = ["Aether Cycle", "The Long Road", "Nocturne"];
const SERIES_EVERY = 4;

export interface SeedOptions {
  /** Prefix for generated ids (default `"seed"`), so seeds are distinguishable. */
  readonly idPrefix?: string;
  /** Base timestamp for `addedAt`; each book is offset so sort-by-added varies. */
  readonly now?: number;
  /** MIME to stamp on generated books. Default `application/epub+zip`. */
  readonly mime?: string;
}

/** Generate `count` synthetic books. Pure — no DB, no globals. */
export function generateBooks(
  count: number,
  options: SeedOptions = {},
): NewBook[] {
  const prefix = options.idPrefix ?? "seed";
  const now = options.now ?? 0;
  const mime = options.mime ?? "application/epub+zip";
  const books: NewBook[] = [];
  for (let i = 0; i < count; i += 1) {
    const adjective = ADJECTIVES[i % ADJECTIVES.length];
    const noun = NOUNS[(i * 3) % NOUNS.length];
    const inSeries = i % SERIES_EVERY === 0;
    const series = inSeries ? SERIES[(i / SERIES_EVERY) % SERIES.length] : null;
    books.push({
      id: `${prefix}-${i}`,
      title: `The ${adjective} ${noun} #${i}`,
      authors: [AUTHORS[i % AUTHORS.length] ?? "Unknown"],
      series: series ?? null,
      seriesIndex: inSeries ? Math.floor(i / SERIES.length) + 1 : null,
      mime,
      coverPath: null,
      // Descending recency across the batch so "added" sort has spread.
      addedAt: now - i * 1000,
    });
  }
  return books;
}

/**
 * Insert `count` synthetic books into `db`. Idempotent per id (upsert), so
 * re-seeding replaces rather than duplicates. Returns the number written.
 */
export async function seedBooks(
  db: Database,
  count: number,
  options: SeedOptions = {},
): Promise<number> {
  const books = generateBooks(count, { now: Date.now(), ...options });
  for (const book of books) {
    await upsertBook(db, book);
  }
  return books.length;
}
