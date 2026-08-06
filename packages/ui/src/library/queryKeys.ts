/**
 * Shared TanStack Query key conventions for catalog/library data (SPEC §8). Kept
 * framework-free — plain readonly arrays — so every shell (web now, mobile
 * later) caches under the same key namespace and invalidations line up. The
 * `ListBooksArgs` shape mirrors `@endpaper/data`'s `ListBooksOptions` structurally
 * without importing it, keeping the dependency edge out of `packages/ui`.
 */

export interface ListBooksArgs {
  readonly filter?: string;
  readonly sourceId?: string;
  readonly series?: string;
  readonly sort?: string;
  readonly order?: string;
  readonly limit?: number;
  readonly offset?: number;
}

/** Query-key factory for the books catalog. */
export const bookQueryKeys = {
  /** Root of the books namespace — pass to `invalidateQueries` to drop all. */
  all: ["books"] as const,
  /** Key for a specific `listBooks` argument set. */
  list(args: ListBooksArgs = {}) {
    return [...bookQueryKeys.all, "list", args] as const;
  },
  /** Key for a single book by id. */
  detail(id: string) {
    return [...bookQueryKeys.all, "detail", id] as const;
  },
} as const;
