/**
 * @libartus/server — Hono sync server + kosync compat + authenticated
 * media/OPDS proxy (SPEC §7.3). Shares only the `@libartus/data` schema.
 *
 * This barrel exports the app factory and the pieces tests reach for; the
 * runnable entrypoint is `main.ts` (a thin `@hono/node-server` listener) and
 * the admin CLI is `mint-token.ts`.
 */

export { type AppEnv, type CreateAppOptions, createApp } from "./app.js";
export { RateLimiter } from "./auth.js";
export { openServerDb, type ServerDb } from "./db.js";
export { koreaderPartialMd5, PARTIAL_MD5_OFFSETS } from "./partial-md5.js";
export {
  assertHostAllowed,
  classifyIp,
  type ResolveHost,
  SsrfError,
} from "./ssrf.js";
export { type ProxySource, ServerStore } from "./store.js";
