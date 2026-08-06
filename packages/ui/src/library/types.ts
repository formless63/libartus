/**
 * The narrow shape the library grid renders. Deliberately a structural subset
 * of `@libartus/data`'s `Book` (id/title/authors/series/seriesIndex/coverPath)
 * so callers pass `Book[]` straight through — but declared here so `packages/ui`
 * stays decoupled from the data package (no import, no dependency edge).
 */
export interface LibraryItem {
  readonly id: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly series: string | null;
  readonly seriesIndex: number | null;
  readonly coverPath: string | null;
}
