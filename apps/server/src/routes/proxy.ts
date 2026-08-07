/**
 * Authenticated media/OPDS proxy (SPEC §7.3, §10.4 — SSRF guards NORMATIVE).
 *
 * `ALL /proxy/:sourceId/*` forwards to a configured source with server-stored
 * credentials, so the web client browses an authed Kavita/Komga/OPDS without
 * ever holding a credential (D1). Every guard below is required and tested:
 *
 *  - Only an explicitly-configured `:sourceId` resolves to a target; an unknown
 *    id is 404 (no arbitrary URL is ever reachable).
 *  - The target host is DNS-resolved and every address checked before each
 *    fetch — loopback/link-local/private/metadata rejected per {@link ssrf.ts}
 *    (private allowed only for an admin-configured `allowPrivate` source; cloud
 *    metadata always rejected).
 *  - Redirects are never followed off the configured origin: `redirect:manual`,
 *    and any `Location` whose origin differs from the source base is rejected.
 *  - The inbound client `Authorization` (and cookies) are stripped; the stored
 *    server-side creds are injected. The client's bearer never reaches upstream,
 *    and the upstream creds never reach the client.
 *  - On the response path, credential/scope-carrying upstream headers
 *    (`Set-Cookie`, `WWW-Authenticate`, `Proxy-Authenticate`, …) are stripped so
 *    a compromised/hostile book server can't plant a cookie or an auth prompt on
 *    our sync-server origin (audit F4).
 */

import { Hono } from "hono";
import type { AppEnv } from "../app.js";
import { assertHostAllowed, type ResolveHost, SsrfError } from "../ssrf.js";
import type { ServerStore } from "../store.js";

/** Minimal fetch shape, injected so tests never touch the network. */
export type FetchImpl = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface ProxyDeps {
  readonly store: ServerStore;
  readonly fetchImpl: FetchImpl;
  readonly resolveHost: ResolveHost;
  readonly maxRedirects?: number;
}

/** Request headers never forwarded upstream (creds stripped, hop-by-hop dropped). */
const STRIP_REQUEST_HEADERS = new Set([
  "authorization", // client's bearer — MUST NOT leak upstream
  "cookie",
  "host",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "proxy-authorization",
  "proxy-connection",
  "content-length",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-real-ip",
]);

/**
 * Response headers dropped on the way back. Two groups:
 *
 *  - Hop-by-hop / framing headers that don't apply after `fetch` decoded the
 *    body (`content-encoding`, `content-length`, …).
 *  - Credential / scope-carrying headers a compromised or hostile configured
 *    book server could use to attack OUR sync-server origin (audit F4): a
 *    `Set-Cookie` would plant a cookie on the proxy origin (session fixation /
 *    injection) and a `WWW-Authenticate` / `Proxy-Authenticate` would pop a
 *    browser auth prompt that appears to come from us. The proxy speaks only in
 *    bodies + benign headers, so none of these ever belong on the client path.
 */
const STRIP_RESPONSE_HEADERS = new Set([
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "set-cookie",
  "set-cookie2",
  "www-authenticate",
  "proxy-authenticate",
  "authentication-info",
  "proxy-authentication-info",
]);

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export function proxyRoutes(deps: ProxyDeps): Hono<AppEnv> {
  const { store, fetchImpl, resolveHost } = deps;
  const maxRedirects = deps.maxRedirects ?? 5;
  const r = new Hono<AppEnv>();

  r.all("/:sourceId/*", async (c) => {
    const sourceId = c.req.param("sourceId");
    const source = store.getProxySource(sourceId);
    if (!source) return c.json({ error: "unknown source" }, 404);

    let base: URL;
    try {
      base = new URL(source.baseUrl);
    } catch {
      return c.json({ error: "source misconfigured" }, 502);
    }
    if (base.protocol !== "http:" && base.protocol !== "https:") {
      return c.json({ error: "unsupported scheme" }, 502);
    }

    // Remainder of the path after `/proxy/:sourceId`, plus the query string.
    const reqUrl = new URL(c.req.url);
    const marker = `/proxy/${sourceId}`;
    const idx = reqUrl.pathname.indexOf(marker);
    const rest = idx >= 0 ? reqUrl.pathname.slice(idx + marker.length) : "";
    const basePath = base.pathname.replace(/\/+$/, "");
    let target: URL;
    try {
      target = new URL(basePath + rest + reqUrl.search, base.origin);
    } catch {
      return c.json({ error: "bad target" }, 400);
    }

    // Strip inbound creds/hop-by-hop, inject stored server-side creds.
    const headers = new Headers();
    for (const [k, v] of c.req.raw.headers) {
      if (!STRIP_REQUEST_HEADERS.has(k.toLowerCase())) headers.set(k, v);
    }
    for (const [k, v] of Object.entries(source.injectHeaders)) {
      headers.set(k, v);
    }

    const method = c.req.method;
    const body =
      method === "GET" || method === "HEAD"
        ? undefined
        : await c.req.arrayBuffer();

    try {
      let current = target;
      for (let hop = 0; hop <= maxRedirects; hop++) {
        // Re-validate on EVERY hop (a same-origin redirect can still change host
        // if the origin's DNS changes; we resolve and classify each time).
        await assertHostAllowed(
          current.hostname,
          source.allowPrivate,
          resolveHost,
        );

        const upstream = await fetchImpl(current, {
          method,
          headers,
          body,
          redirect: "manual",
        });

        if (REDIRECT_STATUSES.has(upstream.status)) {
          const location = upstream.headers.get("location");
          if (!location) return passthrough(upstream);
          let next: URL;
          try {
            next = new URL(location, current);
          } catch {
            throw new SsrfError(
              "malformed redirect target",
              "redirect-off-origin",
            );
          }
          if (next.origin !== base.origin) {
            throw new SsrfError(
              `redirect off configured origin: ${next.origin}`,
              "redirect-off-origin",
            );
          }
          current = next;
          continue;
        }
        return passthrough(upstream);
      }
      throw new SsrfError("too many redirects", "redirect-off-origin");
    } catch (err) {
      if (err instanceof SsrfError) {
        return c.json(
          { error: "blocked by proxy policy", reason: err.reason },
          502,
        );
      }
      return c.json({ error: "upstream request failed" }, 502);
    }
  });

  return r;
}

/**
 * Copy an upstream response back to the client, dropping hop-by-hop framing
 * headers AND any credential/scope-carrying headers (see
 * {@link STRIP_RESPONSE_HEADERS}) so a hostile book server can't land a cookie
 * or an auth prompt on our origin.
 */
function passthrough(upstream: Response): Response {
  const headers = new Headers();
  for (const [k, v] of upstream.headers) {
    if (!STRIP_RESPONSE_HEADERS.has(k.toLowerCase())) headers.set(k, v);
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
