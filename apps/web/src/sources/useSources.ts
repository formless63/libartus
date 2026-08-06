/**
 * Configured-sources list query (M2-9). Wraps `listSources` in TanStack Query
 * so the sources screen re-renders when a source is added/removed. Local SQLite
 * read; mutations invalidate `sourceQueryKeys.all`.
 */

import { type Database, listSources, type Source } from "@endpaper/data";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";

export const sourceQueryKeys = {
  all: ["sources"] as const,
} as const;

export function useSources(db: Database): UseQueryResult<Source[]> {
  return useQuery({
    queryKey: sourceQueryKeys.all,
    queryFn: () => listSources(db),
  });
}
