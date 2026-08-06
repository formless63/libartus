/**
 * Build a search feed URL for the browse screen (M2-10, SPEC §6.7/§6.2).
 *
 * Gutenberg has a first-party search feed (`gutenbergSearchUrl`); generic OPDS
 * advertises a templated `searchUrl` carrying `{searchTerms}` (OpenSearch). Pure
 * so the branching is unit-tested. Returns `undefined` when a source exposes no
 * usable search endpoint (the UI then hides the search box).
 */

import { gutenbergSearchUrl, type SourceKind } from "@endpaper/connectors";

/** OpenSearch template token OPDS feeds use for the query string. */
const SEARCH_TERMS_TOKEN = "{searchTerms}";

export function buildSearchUrl(
  input: {
    /** Persisted source kind (`opds` for presets), plus a preset hint. */
    readonly kind: SourceKind;
    /** A templated/descriptor search URL advertised by the catalog, if any. */
    readonly catalogSearchUrl?: string;
  },
  query: string,
): string | undefined {
  const q = query.trim();
  if (q === "") return undefined;

  if (input.kind === "gutenberg") return gutenbergSearchUrl(q);

  const template = input.catalogSearchUrl;
  if (template?.includes(SEARCH_TERMS_TOKEN)) {
    return template.replace(SEARCH_TERMS_TOKEN, encodeURIComponent(q));
  }
  return undefined;
}
