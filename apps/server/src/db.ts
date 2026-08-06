/**
 * Server database bootstrap (SPEC §7.2, §7.3, §10.4).
 *
 * Opens the better-sqlite3 handle, applies the shared `@libartus/data`
 * migrations (so the server DB is identical to a device DB for the overlapping
 * tables), creates the server-only tables, and hardens the file: the SQLite
 * file is chmod 0600 (SPEC §10.4 — owner-only), WAL is enabled for concurrent
 * reads, and foreign keys are enforced to match production device behaviour.
 */

import { chmodSync } from "node:fs";
import {
  betterSqliteExec,
  createDatabase,
  type Database,
  runMigrations,
} from "@libartus/data";
import BetterSqlite3 from "better-sqlite3";
import { ServerStore } from "./store.js";

/** Everything a request handler needs to touch storage. */
export interface ServerDb {
  /** Raw better-sqlite3 handle (server-only tables, pragmas, shutdown). */
  readonly raw: BetterSqlite3.Database;
  /** Drizzle client over the shared schema — used via `@libartus/data` repos. */
  readonly db: Database;
  /** Typed access to the server-only tables. */
  readonly store: ServerStore;
}

/**
 * Open and initialise the server DB at `path` (or `:memory:` for tests).
 * Runs migrations and creates server tables; safe to call on every boot.
 */
export async function openServerDb(path: string): Promise<ServerDb> {
  const raw = new BetterSqlite3(path);
  raw.pragma("journal_mode = WAL");
  raw.pragma("foreign_keys = ON");

  const exec = betterSqliteExec(raw);
  await runMigrations(exec);
  const db = createDatabase(exec);
  const store = ServerStore.init(raw);

  // Owner-only permissions on a real file (SPEC §10.4). `:memory:` and shared
  // temp DBs have no path to chmod, so guard on a concrete filename.
  if (path !== ":memory:" && !path.startsWith("file::memory:")) {
    try {
      chmodSync(path, 0o600);
    } catch {
      // Non-fatal: some filesystems (bind mounts) reject chmod; the operator's
      // volume permissions then govern. The container also creates /data 0700.
    }
  }

  return { raw, db, store };
}
