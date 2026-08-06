/**
 * @endpaper/connectors — OPDS/Kavita/Komga/Gutenberg/Standard Ebooks clients.
 * Pure fetch + parsing over an injectable HttpClient; no ui imports.
 */

/** Injectable HTTP transport (web fetch vs Capacitor native HTTP), SPEC §6. */
export interface HttpClient {
  fetch(url: string, init?: RequestInit): Promise<Response>;
}

export const CONNECTORS_VERSION = "0.0.0";

export * from "./opds/index.js";
