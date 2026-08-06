/**
 * Komga native browse + PSE comic streaming over the sync-server proxy
 * (M4-5, SPEC §6.6/§6.4/§7.3).
 *
 * All Komga traffic goes through the connectors barrel (`KomgaConnector`) over a
 * proxied `HttpClient`, so the §2 boundary holds and the web client holds no
 * book credential (§10.2). The connector requires an in-memory auth to build
 * its request headers; behind the proxy that value is a non-secret PLACEHOLDER:
 * `createProxyHttpClient` overwrites the outgoing `Authorization` with the
 * sync-server device bearer and drops any book-auth header, and the server
 * injects the real Komga cred. So the placeholder never leaves this client and
 * is not a credential.
 *
 * Browse maps the connector's `komga:*` nav/entry href scheme onto the common
 * `Catalog`: no href → libraries (as navigation), `komga:library/<id>` →
 * series, `komga:series/<id>` → books. A book entry carries a `stream-pages`
 * acquisition (§6.4) that `komgaBookProvider` turns into a lazy `PageProvider`
 * the engine's comic host streams page-by-page — no full download.
 */

import type { Catalog, Entry, PageProvider } from "@libartus/connectors";
import { KomgaConnector } from "@libartus/connectors";
import {
  createProxyHttpClient,
  type ProxyConfig,
} from "../connectors/webHttpClient.js";

/**
 * Non-secret placeholder auth. `KomgaConnector` demands an auth context to form
 * request headers; the proxy client overwrites `Authorization` with the device
 * bearer and the server injects the real cred, so this value never leaves the
 * client and carries no login material (§10.2).
 */
const PLACEHOLDER_AUTH = {
  basic: { username: "proxy", password: "proxy" },
} as const;

/** Prefix on `komga:library/<id>` / `komga:series/<id>` nav+entry hrefs. */
const KOMGA_HREF = "komga:";

/**
 * Build a `KomgaConnector` bound to a source's sync-server proxy. `fetchImpl` is
 * injectable so the whole proxy → connector path is testable without a network.
 */
export function createKomgaConnector(
  proxy: ProxyConfig,
  fetchImpl?: typeof fetch,
): KomgaConnector {
  return new KomgaConnector(
    createProxyHttpClient(proxy, fetchImpl ? { fetchImpl } : {}),
    proxy.baseUrl,
    PLACEHOLDER_AUTH,
  );
}

/**
 * Resolve a Komga browse position (from the connector's `komga:*` href scheme)
 * into a common-model {@link Catalog}.
 *
 * - `undefined` / `komga:` root → libraries as navigation links.
 * - `komga:library/<id>` → the library's series as entries.
 * - `komga:series/<id>` → the series' books as entries (each streamable).
 */
export async function resolveKomgaCatalog(
  connector: KomgaConnector,
  href?: string,
): Promise<Catalog> {
  if (!href || href === KOMGA_HREF) {
    const libraries = await connector.libraries();
    return {
      entries: [],
      navigation: libraries.map((l) => connector.libraryToNav(l)),
      pagination: {},
    };
  }

  const rest = href.slice(KOMGA_HREF.length);
  const [kind, id] = splitOnce(rest, "/");
  if (kind === "library" && id) {
    return connector.libraryCatalog(id);
  }
  if (kind === "series" && id) {
    const books = await connector.books(id);
    return {
      entries: books.map((b) => connector.bookToEntry(b)),
      navigation: [],
      pagination: {},
    };
  }
  throw new Error(`resolveKomgaCatalog: unrecognised Komga href "${href}"`);
}

/** The `komga:book/<id>` id embedded in a book entry, or `undefined`. */
export function komgaBookId(entry: Entry): string | undefined {
  const prefix = `${KOMGA_HREF}book/`;
  return entry.id.startsWith(prefix)
    ? entry.id.slice(prefix.length)
    : undefined;
}

/** The streamable (`stream-pages`) acquisition on an entry, if any (§6.4). */
export function streamAcquisition(
  entry: Entry,
): Entry["acquisitions"][number] | undefined {
  return entry.acquisitions.find((a) => a.type === "stream-pages");
}

/**
 * A lazy {@link PageProvider} for a Komga book's pages (§6.4/§6.6). Delegates to
 * the adapter's `bookPageProvider`, which normalises Komga's 1-based native page
 * endpoint to the 0-based `PageProvider` contract the engine's comic host
 * consumes. Pass `count` (e.g. `book.media.pagesCount`) to skip a metadata
 * round-trip. Nothing is fetched until the reader loads a page.
 */
export function komgaBookProvider(
  connector: KomgaConnector,
  bookId: string,
  count?: number,
): Promise<PageProvider> {
  return connector.bookPageProvider(bookId, count);
}

function splitOnce(s: string, sep: string): [string, string] {
  const i = s.indexOf(sep);
  return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + sep.length)];
}
