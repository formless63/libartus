/**
 * Standard Ebooks preset — SPEC §6.8.
 *
 * OPDS at https://standardebooks.org/feeds/opds. Access is HTTP Basic with a
 * Patrons Circle email as the username and an EMPTY password — verified against
 * live behavior 2026-08-06, where an unauthenticated request returns:
 *
 *   401  WWW-Authenticate: Basic realm="Enter your Patrons Circle email
 *        address and leave the password empty."
 *
 * Per D1 / SPEC §10.2 the connector never stores credentials: the caller (a
 * harness) injects the patron email at call time; we build the Basic header and
 * pass it through opaquely, never logging or persisting it.
 */
import { fetchCatalog } from "../catalog.js";
import type { HttpClient } from "../index.js";
import type { Catalog, Source } from "../model.js";
import { basicAuthHeader, withAuthorization } from "../opds/http.js";
import { STANDARD_EBOOKS } from "./urls.js";

/** Standard Ebooks credentials: a Patrons Circle email; password is always empty. */
export interface StandardEbooksCredentials {
  patronEmail: string;
}

/** The Standard Ebooks source descriptor (OPDS, no progress reporting). */
export function standardEbooksSource(): Source {
  return {
    id: "standard-ebooks",
    kind: "standard-ebooks",
    baseUrl: STANDARD_EBOOKS.opds,
    name: "Standard Ebooks",
    progress: "none",
  };
}

/**
 * Builds the HTTP Basic `Authorization` header for a Patrons Circle email.
 * Password is empty per the live realm (see module header).
 */
export function standardEbooksAuthHeader(patronEmail: string): string {
  return basicAuthHeader(patronEmail, "");
}

/**
 * Browses the Standard Ebooks OPDS catalog. With `credentials`, sends HTTP Basic
 * (patron email, empty password) for the full catalog; without, the request is
 * unauthenticated (the live server returns 401 → `OpdsHttpError`).
 */
export function browseStandardEbooks(
  client: HttpClient,
  options: {
    url?: string;
    credentials?: StandardEbooksCredentials;
    init?: RequestInit;
  } = {},
): Promise<Catalog> {
  const url = options.url ?? STANDARD_EBOOKS.opds;
  const init = options.credentials
    ? withAuthorization(
        options.init,
        standardEbooksAuthHeader(options.credentials.patronEmail),
      )
    : options.init;
  return fetchCatalog(client, url, init);
}
