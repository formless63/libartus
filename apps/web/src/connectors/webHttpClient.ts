/**
 * Web `HttpClient` adapter (M2-10, SPEC §6 / §7.3).
 *
 * A thin adapter over the browser `fetch`, implementing the connectors'
 * `HttpClient` interface. This is the ONLY place `apps/web` speaks HTTP for book
 * sources; every connector call receives this client so the §2 boundary holds
 * (ui/apps reach servers only through `@libartus/connectors`).
 *
 * ── CORS reality (M2-10) ──────────────────────────────────────────────────
 * A browser `fetch` to a cross-origin OPDS host (e.g. gutenberg.org) is
 * CORS-blocked — those servers send no `Access-Control-Allow-Origin`. The real
 * fix is the authenticated sync-server proxy in SPEC §7.3 (M5): the web client
 * holds zero credentials and dodges CORS/mixed-content behind it.
 *
 * Until M5, a WORKING dev demo needs a way through. `toRequestUrl` rewrites
 * known preset origins onto a DEV-ONLY Vite `server.proxy` route (see
 * `vite.config.ts` and `apps/web/README.md`). This is dev-only sugar: it is
 * gated on `dev`, changes no security invariant (still same-origin fetch, still
 * no stored creds), and production cross-origin browse depends on the M5 proxy.
 */

import type { HttpClient } from "@libartus/connectors";

/** A preset origin and the dev Vite-proxy path it is rewritten onto. */
interface DevProxyRoute {
  /** Absolute origin the OPDS feed URLs carry (scheme + host). */
  readonly origin: string;
  /** Same-origin dev path that `vite.config.ts` proxies back to `origin`. */
  readonly proxyPath: string;
}

/**
 * Dev proxy routes. Keep in sync with `server.proxy` in `apps/web/vite.config.ts`
 * — the rewrite here and the proxy target there are two halves of one hop.
 */
export const DEV_PROXY_ROUTES: readonly DevProxyRoute[] = [
  { origin: "https://www.gutenberg.org", proxyPath: "/opds/gutenberg" },
];

/**
 * Map a real feed URL to the URL the browser should actually fetch.
 *
 * In dev, a known preset origin is rewritten onto its same-origin Vite-proxy
 * path so the fetch is same-origin (no CORS). Outside dev — and for any origin
 * not in {@link DEV_PROXY_ROUTES} — the URL passes through unchanged (production
 * cross-origin browse rides the M5 server proxy, not this).
 */
export function toRequestUrl(url: string, dev: boolean): string {
  if (!dev) return url;
  for (const route of DEV_PROXY_ROUTES) {
    if (url === route.origin || url.startsWith(`${route.origin}/`)) {
      return route.proxyPath + url.slice(route.origin.length);
    }
  }
  return url;
}

export interface WebHttpClientOptions {
  /** Whether the dev proxy rewrite is active. Default: `import.meta.env.DEV`. */
  readonly dev?: boolean;
  /** Injectable fetch (tests). Default: the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
}

/**
 * Build the web `HttpClient`. Every request flows through {@link toRequestUrl}
 * so the dev-proxy rewrite is applied uniformly (feed links, cover URLs, and
 * acquisition downloads all carry absolute preset origins).
 */
export function createWebHttpClient(
  options: WebHttpClientOptions = {},
): HttpClient {
  const dev = options.dev ?? import.meta.env.DEV;
  const doFetch = options.fetchImpl ?? ((u, i) => fetch(u, i));
  return {
    fetch(url, init) {
      return doFetch(toRequestUrl(url, dev), init);
    },
  };
}

// ── Proxied (authenticated) client — SPEC §7.3 / §10.2 (M5-5) ───────────────
//
// The web client must never hold a book-server credential (§10.2, D1). To
// browse an AUTHENTICATED Kavita/Komga/OPDS source it routes every request
// through the sync server's proxy (`ALL /proxy/:sourceId/*`, §7.3): the client
// carries only the sync-server DEVICE TOKEN (a bearer that authenticates the
// device to the sync server), and the server injects the real book-server creds
// server-side. The book password/apiKey lives in the server's `proxy_sources`
// config and is *never* on this client.

/**
 * What a proxied source needs to rewrite its book-server traffic onto the sync
 * server. `token` is the sync-server device bearer — NOT the book-server
 * credential, which the client never possesses (§10.2).
 */
export interface ProxyConfig {
  /** Base URL of the sync server (e.g. `https://sync.example`). */
  readonly syncServerUrl: string;
  /** The configured source id the sync server keys its proxy target by. */
  readonly sourceId: string;
  /** The book-server base URL the connector builds absolute URLs against. */
  readonly baseUrl: string;
  /** Sync-server device bearer token (§7.3). Never a book-server secret. */
  readonly token: string;
}

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * Rewrite a book-server URL onto the sync-server proxy path.
 *
 * The connector builds absolute URLs against {@link ProxyConfig.baseUrl}
 * (feed/browse endpoints, cover images, PSE page templates). This strips that
 * base and re-roots the remainder under `${syncServerUrl}/proxy/${sourceId}`,
 * mirroring exactly what the server's proxy re-prepends (`base.pathname + rest`,
 * SPEC §7.3). A URL not under `baseUrl` is passed through unchanged (defensive:
 * every connector URL for a proxied source is under its base).
 */
export function toProxyUrl(url: string, proxy: ProxyConfig): string {
  const base = trimTrailingSlash(proxy.baseUrl);
  const sync = trimTrailingSlash(proxy.syncServerUrl);
  // The source id is placed raw (un-encoded) into the path: the server matches
  // its `:sourceId` marker against the decoded path, so an encoded id would
  // break that match. Configured ids are UUIDs / simple slugs.
  const prefix = `${sync}/proxy/${proxy.sourceId}`;
  if (url === base) return prefix;
  if (url.startsWith(`${base}/`)) return prefix + url.slice(base.length);
  return url;
}

export interface ProxyHttpClientOptions {
  /** Injectable fetch (tests). Default: the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
}

/**
 * Build an `HttpClient` that routes a source's traffic through the sync-server
 * proxy (§7.3). Two invariants it enforces on every request:
 *
 *  1. URL rewrite — the book-server URL is re-rooted onto the proxy path so the
 *     browser makes a *same-origin-to-the-sync-server* request (no CORS, no
 *     mixed content), and the server forwards it to the real origin.
 *  2. No book credential leaves the client — the outgoing `Authorization` is
 *     forced to the sync-server device bearer, and any book-auth header a
 *     connector attached (`Authorization: Basic …`, `X-API-Key: …`) is dropped
 *     or overwritten. The server strips the device bearer in turn and injects
 *     the real book creds (§7.3, §10.2). The book secret is never on this
 *     client to leak.
 */
export function createProxyHttpClient(
  proxy: ProxyConfig,
  options: ProxyHttpClientOptions = {},
): HttpClient {
  const doFetch = options.fetchImpl ?? ((u, i) => fetch(u, i));
  return {
    fetch(url, init) {
      const headers = new Headers(init?.headers);
      // Drop any book-server auth a connector attached; only the sync-server
      // device bearer may leave this client (§10.2).
      headers.delete("x-api-key");
      headers.set("Authorization", `Bearer ${proxy.token}`);
      return doFetch(toProxyUrl(url, proxy), { ...init, headers });
    },
  };
}
