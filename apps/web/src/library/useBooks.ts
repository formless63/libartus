/**
 * `useBooks` — the library list query (M2-7/M2-8). Wraps the `@endpaper/data`
 * books repository in TanStack Query, keyed by the shared `bookQueryKeys` so
 * caches and invalidations line up across shells. The DB read is the query fn;
 * caching gives dedup + structural sharing so the virtualized grid re-renders
 * minimally as filters change.
 */

import {
  type Book,
  type Database,
  type ListBooksOptions,
  listBooks,
} from "@endpaper/data";
import { bookQueryKeys } from "@endpaper/ui";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";

export function useBooks(
  db: Database,
  options: ListBooksOptions = {},
): UseQueryResult<Book[]> {
  return useQuery({
    queryKey: bookQueryKeys.list(options),
    queryFn: () => listBooks(db, options),
  });
}
