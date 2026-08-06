/**
 * Preset source endpoint URLs — SPEC §6.7, §6.8.
 *
 * Kept in one place because, per §6.7, these "change rarely but do change".
 * First-party, keyless (Gutenberg) or HTTP-Basic-gated (Standard Ebooks) OPDS.
 * Verified reachable 2026-08-06.
 */

/** Project Gutenberg OPDS (Atom) — first-party, keyless (§6.7). */
export const GUTENBERG = {
  /** Root/start acquisition+navigation feed. */
  root: "https://www.gutenberg.org/ebooks.opds/",
  /** Search feed; caller appends `?query=<terms>` (see `gutenbergSearchUrl`). */
  searchBase: "https://www.gutenberg.org/ebooks/search.opds/",
  /** OpenSearch description document advertised by the feeds. */
  opensearch: "https://www.gutenberg.org/catalog/osd-books.xml",
} as const;

/** Standard Ebooks OPDS — HTTP Basic with a Patrons Circle email (§6.8). */
export const STANDARD_EBOOKS = {
  /** OPDS root. Unauthenticated → 401 challenge; full catalog via HTTP Basic. */
  opds: "https://standardebooks.org/feeds/opds",
} as const;
