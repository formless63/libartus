/**
 * @libartus/connectors — OPDS/Kavita/Komga/Gutenberg/Standard Ebooks clients.
 * Pure fetch + parsing over an injectable HttpClient; no ui imports.
 */

/** Injectable HTTP transport (web fetch vs Capacitor native HTTP), SPEC §6. */
export interface HttpClient {
  fetch(url: string, init?: RequestInit): Promise<Response>;
}

export const CONNECTORS_VERSION = "0.0.0";

// Unified fetch + Atom-vs-JSON content-type routing (SPEC §6.2/§6.3).
export {
  detectOpdsFlavor,
  fetchCatalog,
  type OpdsFlavor,
  parseCatalog,
} from "./catalog.js";
// Server auto-detection (SPEC §6.9, §10.3).
export {
  type DetectCredentials,
  type DetectedKind,
  type DetectionResult,
  type DetectOptions,
  detectSource,
} from "./detect.js";
// Kavita native connector (SPEC §6.5).
export * from "./kavita/index.js";
// Common model (SPEC §6.1) — the shape every connector maps onto.
export type {
  Acquisition,
  Catalog,
  Entry,
  NavLink,
  Pagination,
  ProgressCapability,
  Source,
  SourceKind,
} from "./model.js";
// OPDS 1.2 (Atom) parser + typed feed model.
export * from "./opds/index.js";
export { opdsFeedToCatalog } from "./opds/to-model.js";
// OPDS 2.0 (JSON) parser.
export { parseOpds2Feed } from "./opds2/parse.js";
export {
  OPDS2_MEDIA_TYPE,
  OPDS2_PUBLICATION_MEDIA_TYPE,
} from "./opds2/types.js";
// Presets (SPEC §6.7 Gutenberg, §6.8 Standard Ebooks).
export * from "./presets/index.js";
