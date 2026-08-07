/**
 * In-process test harness (not exported from the package barrel). Spins up the
 * full app over a fresh in-memory server DB, so suites drive every surface via
 * `app.request(...)` with injected fetch/DNS fakes and no real network.
 */

import type { Hono } from "hono";
import type { AppEnv, CreateAppOptions } from "./app.js";
import { createApp } from "./app.js";
import { RateLimiter } from "./auth.js";
import { openServerDb, type ServerDb } from "./db.js";
import type { FetchImpl } from "./routes/proxy.js";
import type { ResolveHost } from "./ssrf.js";

export interface TestServer {
  readonly app: Hono<AppEnv>;
  readonly serverDb: ServerDb;
  readonly store: ServerDb["store"];
  readonly db: ServerDb["db"];
  readonly raw: ServerDb["raw"];
  readonly limiter: RateLimiter;
}

export async function makeTestServer(
  over: Partial<Omit<CreateAppOptions, "serverDb">> & {
    fetchImpl?: FetchImpl;
    resolveHost?: ResolveHost;
  } = {},
): Promise<TestServer> {
  const serverDb = await openServerDb(":memory:");
  const limiter = over.rateLimiter ?? new RateLimiter();
  const app = createApp({
    serverDb,
    fetchImpl: over.fetchImpl,
    resolveHost: over.resolveHost,
    rateLimiter: limiter,
    now: over.now,
    trustedProxyHops: over.trustedProxyHops,
  });
  return {
    app,
    serverDb,
    store: serverDb.store,
    db: serverDb.db,
    raw: serverDb.raw,
    limiter,
  };
}

/**
 * Env bindings that make `@hono/node-server`'s `getConnInfo` report a fixed
 * socket peer, so `app.request(path, init, fromPeer("1.2.3.4"))` exercises the
 * peer-keyed rate-limiter (SPEC §10.4) without opening a real socket.
 */
export function fromPeer(address: string): {
  incoming: { socket: { remoteAddress: string; remoteFamily: string } };
} {
  return {
    incoming: {
      socket: {
        remoteAddress: address,
        remoteFamily: address.includes(":") ? "IPv6" : "IPv4",
      },
    },
  };
}

/** JSON request helper with a bearer token attached. */
export function authed(
  token: string,
  body?: unknown,
  method = "GET",
): RequestInit {
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  return {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  };
}
