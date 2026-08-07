/**
 * kosync-compatible surface (SPEC §7.3) for KOReader interop.
 *
 * KOReader's built-in progress sync ("KOSync") speaks a tiny HTTP protocol
 * (github.com/koreader/koreader-sync-server). We reimplement it against our own
 * store so a KOReader device and a Libartus client share reading position:
 *
 *   POST /users/create           body {username, password}   password = md5(pw)
 *   GET  /users/auth             headers x-auth-user, x-auth-key (= md5(pw))
 *   PUT  /syncs/progress         body {document, progress, percentage, device, device_id}
 *   GET  /syncs/progress/:document
 *
 * `document` is KOReader's partial-MD5 digest of the file (see partial-md5.ts).
 * When we can map that digest to a full sha256 `bookKey` (via a stored alias or
 * the shared `files.partial_md5` column), we also mirror the update into the
 * native `positions` table so both sync surfaces converge on the same book.
 *
 * Response codes mirror the reference server: 201 on create, 402 when the
 * username is taken, 401 for a bad/missing credential, 200 otherwise.
 */

import { type Database, putPosition } from "@libartus/data";
import { type Context, Hono } from "hono";
import type { AppEnv } from "../app.js";
import { type ClientKeyFn, clientKey, type RateLimiter } from "../auth.js";
import type { ServerStore } from "../store.js";

/** kosync stores/returns unix *seconds*, matching the reference server. */
function nowSeconds(now: number): number {
  return Math.floor(now / 1000);
}

function toPercentage(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number.parseFloat(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function kosyncRoutes(
  db: Database,
  store: ServerStore,
  limiter: RateLimiter,
  now: () => number = Date.now,
  getClientKey: ClientKeyFn = clientKey,
): Hono<AppEnv> {
  const r = new Hono<AppEnv>();

  // ── account creation ────────────────────────────────────────────────────
  r.post("/users/create", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      username?: unknown;
      password?: unknown;
    } | null;
    const username = typeof body?.username === "string" ? body.username : "";
    const keyMd5 = typeof body?.password === "string" ? body.password : "";
    if (!username || !keyMd5) {
      return c.json({ message: "Invalid request" }, 400);
    }
    const created = store.createKosyncUser(username, keyMd5, now());
    if (!created) {
      return c.json({ message: "Username is already registered." }, 402);
    }
    return c.json({ username }, 201);
  });

  // ── credential check ────────────────────────────────────────────────────
  r.get("/users/auth", (c) => {
    const auth = authenticate(c, store, limiter, getClientKey);
    if (auth.error) return auth.error;
    return c.json({ authorized: "OK" }, 200);
  });

  // ── push progress ───────────────────────────────────────────────────────
  r.put("/syncs/progress", async (c) => {
    const auth = authenticate(c, store, limiter, getClientKey);
    if (auth.error) return auth.error;

    const body = (await c.req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const document = typeof body?.document === "string" ? body.document : "";
    if (!document) return c.json({ message: "Invalid request" }, 400);

    const percentage = toPercentage(body?.percentage);
    const progress = typeof body?.progress === "string" ? body.progress : null;
    const device = typeof body?.device === "string" ? body.device : null;
    const deviceId =
      typeof body?.device_id === "string" ? body.device_id : null;
    const ts = nowSeconds(now());

    store.putKosyncProgress(auth.username, {
      document,
      progress,
      percentage,
      device,
      device_id: deviceId,
      timestamp: ts,
    });

    // Bridge into the native positions surface when the digest is known.
    const sha256 = store.sha256ForPartialMd5(document);
    if (sha256) {
      await putPosition(db, {
        bookId: sha256,
        device: device ?? deviceId ?? "koreader",
        locator: { type: "koreader", progress, source: "kosync" },
        fraction: percentage ?? 0,
        updatedAt: now(), // positions LWW is in ms
      });
    }

    return c.json({ document, timestamp: ts }, 200);
  });

  // ── pull progress ───────────────────────────────────────────────────────
  r.get("/syncs/progress/:document", (c) => {
    const auth = authenticate(c, store, limiter, getClientKey);
    if (auth.error) return auth.error;
    const document = c.req.param("document");
    const row = store.getKosyncProgress(auth.username, document);
    if (!row) return c.json({}, 200);
    return c.json(row, 200);
  });

  return r;
}

/**
 * Verify the `x-auth-user` / `x-auth-key` headers, rate-limiting failures.
 * Returns `{ username }` on success, or `{ error: Response }` to short-circuit.
 */
function authenticate(
  c: Context<AppEnv>,
  store: ServerStore,
  limiter: RateLimiter,
  getClientKey: ClientKeyFn = clientKey,
): { username: string; error?: undefined } | { username: ""; error: Response } {
  const key = getClientKey(c);
  if (limiter.isLimited(key)) {
    return { username: "", error: c.json({ message: "Unauthorized" }, 429) };
  }
  const username = c.req.header("x-auth-user") ?? "";
  const keyMd5 = c.req.header("x-auth-key") ?? "";
  if (!username || !keyMd5 || !store.verifyKosyncUser(username, keyMd5)) {
    limiter.fail(key);
    return { username: "", error: c.json({ message: "Unauthorized" }, 401) };
  }
  limiter.reset(key);
  return { username };
}
