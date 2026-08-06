/**
 * Runtime entrypoint (SPEC §7.3, §11.2). Opens the server DB from the
 * environment, builds the app with the real fetch + DNS resolver, and listens
 * via `@hono/node-server`. Kept separate from `index.ts` so the app factory
 * stays trivially testable in-process.
 *
 * Env:
 *   LIBARTUS_DB   path to the SQLite file (default ./data/libartus.db)
 *   PORT          listen port (default 8080)
 *   HOST          bind address (default 0.0.0.0)
 */

import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { openServerDb } from "./db.js";

async function main(): Promise<void> {
  const dbPath = process.env.LIBARTUS_DB ?? "./data/libartus.db";
  const port = Number.parseInt(process.env.PORT ?? "8080", 10);
  const hostname = process.env.HOST ?? "0.0.0.0";

  const serverDb = await openServerDb(dbPath);
  const app = createApp({ serverDb });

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
