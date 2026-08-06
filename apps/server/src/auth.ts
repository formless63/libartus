/**
 * Authentication middleware (SPEC §7.3, §10.4).
 *
 *  - Device bearer tokens for the native `/api/v1/*` sync surface: static
 *    per-device tokens, minted by the `mint-token` CLI, compared in constant
 *    time (see {@link ServerStore.verifyToken}).
 *  - A shared failure rate-limiter across both auth surfaces: repeated bad
 *    credentials from one client are throttled (429) so tokens/keys can't be
 *    brute-forced.
 *
 * The kosync surface has its own header scheme (`x-auth-user`/`x-auth-key`) and
 * calls {@link RateLimiter} directly from its handlers.
 */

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

/** Best-effort client key for rate-limiting (first XFF hop, else a constant). */
export function clientKey(c: Context): string {
  const xff = c.req.header("x-forwarded-for");
  if (xff) return xff.split(",")[0]?.trim() || "unknown";
  return c.req.header("x-real-ip") ?? "unknown";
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
): MiddlewareHandler {
  return async (c, next) => {
    const key = clientKey(c);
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
