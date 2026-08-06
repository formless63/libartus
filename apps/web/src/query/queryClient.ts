/**
 * The app's TanStack Query client (M2-7, SPEC §8 catalog/data caching). Local
 * SQLite reads are cheap and always fresh, so we lean on the cache for
 * dedup/structural-sharing rather than network-style staleness: a short
 * `staleTime` avoids refetch storms while list mutations invalidate explicitly.
 */

import { QueryClient } from "@tanstack/react-query";

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Local DB — never fails from being offline; don't hammer on transient
        // errors.
        retry: 1,
        refetchOnWindowFocus: false,
      },
    },
  });
}
