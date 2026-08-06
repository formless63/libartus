/**
 * Unified OPDS fetch + content-type routing — SPEC §6.2, §6.3.
 *
 * OPDS 1.2 (Atom) and OPDS 2.0 (JSON) are the same catalog concept in two wire
 * formats. This module picks the right parser by the response `Content-Type`
 * (`application/opds+json` → OPDS 2.0; Atom/XML → OPDS 1.2) and returns the
 * common §6.1 `Catalog` either way, so callers never branch on format. Pure
 * except for the single injected `HttpClient.fetch`; auth headers pass through
 * opaquely and are never logged or persisted (SPEC §10.2).
 */
import type { HttpClient } from "./index.js";
import type { Catalog } from "./model.js";
import { OpdsHttpError } from "./opds/errors.js";
import { parseOpdsFeed } from "./opds/parse.js";
import { opdsFeedToCatalog } from "./opds/to-model.js";
import { parseOpds2Feed } from "./opds2/parse.js";
import {
  OPDS2_MEDIA_TYPE,
  OPDS2_PUBLICATION_MEDIA_TYPE,
} from "./opds2/types.js";

export type OpdsFlavor = "opds1" | "opds2";

/**
 * Decides OPDS flavor from a `Content-Type` (and, when that's missing/ambiguous,
 * a peek at the body's first non-whitespace char). Any `+json`/`application/json`
 * type is OPDS 2.0; Atom/XML is OPDS 1.2.
 */
export function detectOpdsFlavor(
  contentType: string | null | undefined,
  body?: string,
): OpdsFlavor {
  const ct = (contentType ?? "").toLowerCase();
  if (
    ct.includes(OPDS2_MEDIA_TYPE) ||
    ct.includes(OPDS2_PUBLICATION_MEDIA_TYPE) ||
    ct.includes("+json") ||
    ct.includes("application/json")
  ) {
    return "opds2";
  }
  if (ct.includes("xml") || ct.includes("atom")) return "opds1";
  // Content-type absent or unhelpful: sniff the payload.
  const head = (body ?? "").trimStart()[0];
  return head === "{" ? "opds2" : "opds1";
}

/** Parses a catalog body of either flavor into the common §6.1 `Catalog`. */
export function parseCatalog(
  body: string,
  contentType?: string | null,
): Catalog {
  return detectOpdsFlavor(contentType, body) === "opds2"
    ? parseOpds2Feed(body)
    : opdsFeedToCatalog(parseOpdsFeed(body));
}

/**
 * Fetches `url` via the injected client and parses it into a common `Catalog`,
 * routing Atom vs JSON by the response `Content-Type`. Throws `OpdsHttpError`
 * on a non-2xx response, `OpdsParseError` on an unparsable body.
 */
export async function fetchCatalog(
  client: HttpClient,
  url: string,
  init?: RequestInit,
): Promise<Catalog> {
  const response = await client.fetch(url, init);
  if (!response.ok) throw new OpdsHttpError(url, response.status);
  const body = await response.text();
  return parseCatalog(body, response.headers.get("content-type"));
}
