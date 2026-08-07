/**
 * Authentication middleware (SPEC §7.3, §10.4).
 *
 *  - Device bearer tokens for the native `/api/v1/*` sync surface: static
 *    per-device tokens, minted by the `mint-token` CLI, compared in constant
 *    time (see {@link ServerStore.verifyToken}).
 *  - A shared failure rate-limiter across both auth surfaces: repeated bad
 *    credentials from one client are throttled (429) so tokens/keys can't be
 *    brute-forced. The bucket is keyed on the REAL socket peer, not a forgeable
 *    forwarded header, so a direct attacker can't rotate their budget (see
 *    {@link clientKey}).
 *
 * The kosync surface has its own header scheme (`x-auth-user`/`x-auth-key`) and
 * calls {@link RateLimiter} directly from its handlers.
 */

import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context, MiddlewareHandler } from "hono";
import type { ServerStore } from "./store.js";

/**
 * Fixed-window failure limiter, keyed per client. Deliberately in-memory: a
 * single small container is the deployment target (SPEC §11.2), and the window
 * is short, so a process restart clearing the map is acceptable.
 */
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly maxFailures = 10,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** True when the key has exceeded its failure budget in the current window. */
  isLimited(key: string): boolean {
    const e = this.hits.get(key);
    if (!e) return false;
    if (this.now() > e.resetAt) {
      this.hits.delete(key);
      return false;
    }
    return e.count >= this.maxFailures;
  }

  /** Record a failed attempt; returns true if the key is now limited. */
  fail(key: string): boolean {
    const t = this.now();
    const e = this.hits.get(key);
    if (!e || t > e.resetAt) {
      this.hits.set(key, { count: 1, resetAt: t + this.windowMs });
      return 1 >= this.maxFailures;
    }
    e.count += 1;
    return e.count >= this.maxFailures;
  }

  /** Clear a key after a successful auth so a good client is never throttled. */
  reset(key: string): void {
    this.hits.delete(key);
  }
}

/**
 * Function that derives the rate-limit bucket key from a request. Configured
 * once (with the trusted-proxy hop count) and shared across both auth surfaces.
 */
export type ClientKeyFn = (c: Context) => string;

/**
 * The real socket peer address, via `@hono/node-server`'s conninfo helper. This
 * is the TCP remote address the server actually accepted the connection from —
 * NOT anything the client can forge. Returns `undefined` when unavailable (e.g.
 * an in-process `app.request(...)` test with no injected socket env).
 */
function socketPeer(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    return undefined;
  }
}

/**
 * Client key for the failure rate-limiter (SPEC §10.4). Security-critical: the
 * kosync `x-auth-key` = md5(password) surface is brute-forceable, so the bucket
 * MUST NOT be attacker-controllable — otherwise an attacker reaching the server
 * directly rotates `X-Forwarded-For` to mint a fresh budget per request and
 * defeats the limiter (audit F2).
 *
 * Therefore we key on the REAL socket peer by default and trust forwarded
 * headers ONLY when explicitly configured behind reverse proxies via
 * `trustedHops` (the number of trusted proxy hops in front of the server; set
 * from the `TRUST_PROXY_HOPS` env in `main.ts`, default 0 = trust nothing):
 *
 *  - `trustedHops === 0` (default): always the socket peer. `X-Forwarded-For` /
 *    `X-Real-IP` are IGNORED — a direct attacker cannot rotate their bucket.
 *  - `trustedHops === n`: the client is the address `n` hops to the left of the
 *    socket peer in the `[...X-Forwarded-For, socketPeer]` chain (each proxy
 *    appends the address it saw). If the chain is shorter than `n` (spoofed /
 *    misconfigured), we clamp to the left-most entry rather than trusting a
 *    forged tail. When no usable `X-Forwarded-For` is present we honour a single
 *    `X-Real-IP` (nginx `real_ip`), else fall back to the socket peer.
 */
export function clientKey(c: Context, trustedHops = 0): string {
  const peer = socketPeer(c);
  if (trustedHops > 0) {
    const xff = c.req.header("x-forwarded-for");
    if (xff) {
      const forwarded = xff
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const chain = [...forwarded, peer ?? "unknown"];
      const idx = chain.length - 1 - trustedHops;
      return chain[Math.max(0, idx)] ?? peer ?? "unknown";
    }
    const realIp = c.req.header("x-real-ip")?.trim();
    if (realIp) return realIp;
  }
  return peer ?? "unknown";
}

/** Parse a `Bearer <token>` Authorization header. */
function bearerToken(c: Context): string | null {
  const h = c.req.header("authorization");
  if (!h) return null;
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m?.[1]?.trim() ?? null;
}

/**
 * Build the device-bearer middleware. On success it stashes the device label on
 * the context (`c.set("device", …)`); on failure it records a rate-limit hit
 * and returns 401 (or 429 once the client is throttled).
 */
export function bearerAuth(
  store: ServerStore,
  limiter: RateLimiter,
  getClientKey: ClientKeyFn = clientKey,
): MiddlewareHandler {
  return async (c, next) => {
    const key = getClientKey(c);
    if (limiter.isLimited(key)) {
      return c.json({ error: "too many failed attempts" }, 429);
    }
    const token = bearerToken(c);
    const result = token ? store.verifyToken(token) : null;
    if (!result) {
      limiter.fail(key);
      return c.json({ error: "unauthorized" }, 401);
    }
    limiter.reset(key);
    c.set("device", result.device);
    await next();
    return undefined;
  };
}
