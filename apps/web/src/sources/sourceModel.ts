/**
 * Source-kind mapping + the D1 needs-credentials rule (M2-9, SPEC §6.9/§10.2).
 *
 * Pure logic, isolated from the DB/UI so it is unit-tested directly. Two concerns:
 *
 *  1. The connectors model's `SourceKind` (opds | kavita | komga | gutenberg |
 *     standard-ebooks) is wider than the persisted `sources.kind` (kavita |
 *     komga | opds). The presets are OPDS under the hood, so they store as
 *     `"opds"`; the concrete preset identity is carried by the row `id`.
 *
 *  2. D1 (recorded decision) + SPEC §10.2: the WEB client stores NO secret. A
 *     source that needs auth is saved WITHOUT a credential and marked
 *     "needs credentials"; authed browse waits for the M5 sync-server proxy.
 *     {@link needsCredentials} decides which sources are in that state.
 */

import type { SourceKind as ConnectorKind } from "@libartus/connectors";
import type { SourceKind as DataSourceKind } from "@libartus/data";

/** Map a connectors `SourceKind` onto the persisted `sources.kind` (§7.1). */
export function toDataSourceKind(kind: ConnectorKind): DataSourceKind {
  switch (kind) {
    case "kavita":
      return "kavita";
    case "komga":
      return "komga";
    // opds, gutenberg, standard-ebooks are all OPDS on the wire.
    default:
      return "opds";
  }
}

/**
 * Whether a source needs credentials the web client cannot yet supply (D1).
 *
 * - Gutenberg — keyless, anonymous OPDS: fully works now → `false`.
 * - Standard Ebooks — its WHOLE feed is behind HTTP Basic now (no anonymous
 *   subset), so it always needs creds → `true`.
 * - Kavita / Komga — native servers require auth, and the web client has no
 *   proxy to hold it until M5 → `true`.
 * - Plain OPDS — needs creds only when a probe actually saw 401/403
 *   (`requiresAuth`); an open feed works anonymously.
 */
export function needsCredentials(input: {
  readonly kind: ConnectorKind;
  readonly requiresAuth?: boolean;
}): boolean {
  switch (input.kind) {
    case "gutenberg":
      return false;
    case "standard-ebooks":
    case "kavita":
    case "komga":
      return true;
    default:
      return input.requiresAuth === true;
  }
}

/** True when `url` is a plain-HTTP (non-HTTPS) origin — the §10.3 opt-in gate. */
export function isPlainHttp(url: string): boolean {
  try {
    return new URL(url).protocol === "http:";
  } catch {
    return false;
  }
}
