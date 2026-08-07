/**
 * Runtime entrypoint (SPEC §7.3, §11.2). Opens the server DB from the
 * environment, builds the app with the real fetch + DNS resolver, and listens
 * via `@hono/node-server`. Kept separate from `index.ts` so the app factory
 * stays trivially testable in-process.
 *
 * Env:
 *   LIBARTUS_DB       path to the SQLite file (default ./data/libartus.db)
 *   PORT              listen port (default 8080)
 *   HOST              bind address (default 0.0.0.0)
 *   TRUST_PROXY_HOPS  number of trusted reverse-proxy hops in front of the
 *                     server (default 0). Governs how the auth rate-limiter
 *                     derives the client IP (SPEC §10.4, see auth.ts::clientKey).
 *                     Leave 0 unless the server sits behind proxies you control:
 *                     with 0 the limiter keys on the real socket peer and
 *                     ignores X-Forwarded-For/X-Real-IP so a direct attacker
 *                     cannot rotate their brute-force budget. Set it to the exact
 *                     hop count (e.g. 1 behind a single nginx/Caddy) so the
 *                     genuine client IP is read from the forwarded chain.
 */

import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { openServerDb } from "./db.js";

async function main(): Promise<void> {
  const dbPath = process.env.LIBARTUS_DB ?? "./data/libartus.db";
  const port = Number.parseInt(process.env.PORT ?? "8080", 10);
  const hostname = process.env.HOST ?? "0.0.0.0";
  const parsedHops = Number.parseInt(process.env.TRUST_PROXY_HOPS ?? "0", 10);
  const trustedProxyHops =
    Number.isFinite(parsedHops) && parsedHops > 0 ? parsedHops : 0;

  const serverDb = await openServerDb(dbPath);
  const app = createApp({ serverDb, trustedProxyHops });

  serve({ fetch: app.fetch, port, hostname }, (info) => {
    // eslint-disable-next-line no-console
    console.log(`libartus sync server listening on ${hostname}:${info.port}`);
  });
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("fatal:", err);
  process.exit(1);
});
