/**
 * Hono app assembly (SPEC §7.3). Wires the three surfaces over one server DB:
 *
 *   /api/v1/*          native sync (bearer auth)      → routes/sync.ts
 *   /users, /syncs     kosync interop (own auth)      → routes/kosync.ts
 *   /proxy/:sourceId/* authed SSRF-guarded proxy      → routes/proxy.ts
 *
 * The DB handle and (for the proxy) the fetch + DNS resolver are injected, so
 * tests drive the whole stack in-process via `app.request(...)` with fakes and
 * never open a socket.
 */

import { lookup } from "node:dns/promises";
import { type Context, Hono } from "hono";
import { bearerAuth, clientKey, RateLimiter } from "./auth.js";
import type { ServerDb } from "./db.js";
import { kosyncRoutes } from "./routes/kosync.js";
import type { FetchImpl } from "./routes/proxy.js";
import { proxyRoutes } from "./routes/proxy.js";
import { proxySourcesRoutes } from "./routes/proxy-sources.js";
import { syncRoutes } from "./routes/sync.js";
import type { ResolveHost } from "./ssrf.js";

/** Per-request context set by middleware (the authenticated device label). */
export interface AppEnv {
  Variables: { device: string };
}

export interface CreateAppOptions {
  readonly serverDb: ServerDb;
  /** Injected for the proxy; defaults to the global fetch. */
  readonly fetchImpl?: FetchImpl;
  /** Injected for the proxy; defaults to a real DNS lookup. */
  readonly resolveHost?: ResolveHost;
  /** Shared across auth surfaces; defaults to a fresh 10-per-minute limiter. */
  readonly rateLimiter?: RateLimiter;
  /** Injectable clock (kosync timestamps, token minting) for deterministic tests. */
  readonly now?: () => number;
  /**
   * Number of trusted reverse-proxy hops in front of the server (SPEC §10.4).
   * 0 (default) = trust nothing: the rate-limiter keys on the real socket peer
   * and ignores `X-Forwarded-For`/`X-Real-IP`. Set this to your proxy-hop count
   * ONLY when the server sits behind proxies you control (see {@link clientKey}).
   */
  readonly trustedProxyHops?: number;
}

/** Default DNS resolver: every resolved address of `host`. */
const defaultResolveHost: ResolveHost = async (host) => {
  const addrs = await lookup(host, { all: true });
  return addrs.map((a) => a.address);
};

export function createApp(opts: CreateAppOptions): Hono<AppEnv> {
  const { serverDb } = opts;
  const { db, store } = serverDb;
  const limiter = opts.rateLimiter ?? new RateLimiter();
  const now = opts.now ?? Date.now;
  const fetchImpl = opts.fetchImpl ?? ((i, init) => fetch(i, init));
  const resolveHost = opts.resolveHost ?? defaultResolveHost;
  // One rate-limit key resolver, configured with the trusted-proxy hop count and
  // shared across both auth surfaces so the bucketing policy is uniform (§10.4).
  const trustedProxyHops = opts.trustedProxyHops ?? 0;
  const getClientKey = (c: Context) => clientKey(c, trustedProxyHops);

  const app = new Hono<AppEnv>();

  app.get("/healthz", (c) => c.json({ ok: true }));

  // Native sync surface — bearer-authenticated.
  const api = new Hono<AppEnv>();
  api.use("*", bearerAuth(store, limiter, getClientKey));
  api.route("/", syncRoutes(db, store));
  // Proxy-source management — same bearer auth; registers the creds the proxy
  // injects, validated against the SAME SSRF host rules (SPEC §7.3, §10.4).
  api.route("/proxy-sources", proxySourcesRoutes({ store, resolveHost }));
  app.route("/api/v1", api);

  // kosync surface — its own x-auth-user/x-auth-key scheme.
  app.route("/", kosyncRoutes(db, store, limiter, now, getClientKey));

  // Authenticated proxy — bearer-authenticated, then SSRF-guarded.
  const proxy = new Hono<AppEnv>();
  proxy.use("*", bearerAuth(store, limiter, getClientKey));
  proxy.route("/", proxyRoutes({ store, fetchImpl, resolveHost }));
  app.route("/proxy", proxy);

  return app;
}
