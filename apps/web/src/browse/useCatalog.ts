/**
 * Catalog browse/search query (M2-10, SPEC §8/§6.1).
 *
 * Wraps the connectors' `fetchCatalog` in TanStack Query, keyed by the fetched
 * URL, so browsing navigation links and paging are plain cache lookups. The
 * connectors layer routes OPDS 1.2 (Atom) vs 2.0 (JSON) by content-type; this
 * hook only ever sees the common `Catalog`. Everything flows through the web
 * `HttpClient`, keeping the §2 connectors boundary.
 */

import {
  type Catalog,
  fetchCatalog,
  type HttpClient,
} from "@endpaper/connectors";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";

/** Query-key namespace for browsed catalog pages. */
export const catalogQueryKeys = {
  all: ["catalog"] as const,
  page(url: string) {
    return [...catalogQueryKeys.all, url] as const;
  },
} as const;

export function useCatalog(
  http: HttpClient,
  url: string | undefined,
): UseQueryResult<Catalog> {
  return useQuery({
    queryKey: catalogQueryKeys.page(url ?? ""),
    enabled: Boolean(url),
    queryFn: () => fetchCatalog(http, url as string),
  });
}
