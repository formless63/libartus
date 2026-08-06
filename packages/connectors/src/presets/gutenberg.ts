/**
 * Project Gutenberg preset — SPEC §6.7.
 *
 * A thin wrapper over the OPDS connector pointed at gutenberg.org's first-party,
 * keyless OPDS/Atom feeds. No auth. Endpoint URLs live in `urls.ts`.
 */
import { fetchCatalog } from "../catalog.js";
import type { HttpClient } from "../index.js";
import type { Catalog, Source } from "../model.js";
import { GUTENBERG } from "./urls.js";

/** The Gutenberg source descriptor (keyless, no progress reporting). */
export function gutenbergSource(): Source {
  return {
    id: "gutenberg",
    kind: "gutenberg",
    baseUrl: GUTENBERG.root,
    name: "Project Gutenberg",
    progress: "none",
  };
}

/** Builds the Gutenberg search feed URL for a free-text query. */
export function gutenbergSearchUrl(query: string): string {
  return `${GUTENBERG.searchBase}?query=${encodeURIComponent(query)}`;
}

/** Browses a Gutenberg OPDS feed (defaults to the root/start feed). */
export function browseGutenberg(
  client: HttpClient,
  url: string = GUTENBERG.root,
  init?: RequestInit,
): Promise<Catalog> {
  return fetchCatalog(client, url, init);
}

/** Searches Gutenberg by free-text query, returning a common-model catalog. */
export function searchGutenberg(
  client: HttpClient,
  query: string,
  init?: RequestInit,
): Promise<Catalog> {
  return fetchCatalog(client, gutenbergSearchUrl(query), init);
}
