/**
 * OPDS feed fetching over the injectable HttpClient — SPEC §6, §6.2, §10.2.
 *
 * The parser itself (`parse.ts`) never touches the network; this module is the
 * thin seam that does, so callers can compose "fetch bytes" and "parse bytes"
 * separately or together. Auth material is passed through as an opaque header
 * value only — never logged, never persisted here (SPEC §10.2).
 */
import type { HttpClient } from "../index.js";
import { OpdsHttpError } from "./errors.js";
import { parseOpdsFeed } from "./parse.js";
import type { OpdsFeed } from "./types.js";

/** Builds an `Authorization: Basic ...` header value for OPDS HTTP Basic auth (SPEC §6.2, §6.8). */
export function basicAuthHeader(username: string, password: string): string {
  const token = btoa(`${username}:${password}`);
  return `Basic ${token}`;
}

/**
 * Returns a copy of `init` with `Authorization` set — never mutating the
 * caller's object. Credentials pass through as an opaque header value only,
 * never logged or persisted here (SPEC §10.2, D1: creds are injected by the
 * caller, not stored by connectors).
 */
export function withAuthorization(
  init: RequestInit | undefined,
  authorization: string,
): RequestInit {
  const headers = new Headers(init?.headers);
  headers.set("Authorization", authorization);
  return { ...init, headers };
}

/**
 * Fetches `url` via the injected `HttpClient` and parses the response body as an OPDS feed.
 * Throws `OpdsHttpError` on a non-2xx response, `OpdsParseError` on unparsable XML.
 */
export async function fetchOpdsFeed(
  client: HttpClient,
  url: string,
  init?: RequestInit,
): Promise<OpdsFeed> {
  const response = await client.fetch(url, init);
  if (!response.ok) {
    throw new OpdsHttpError(url, response.status);
  }
  const xml = await response.text();
  return parseOpdsFeed(xml);
}
