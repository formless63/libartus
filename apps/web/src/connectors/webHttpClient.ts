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
