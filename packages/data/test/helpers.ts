/**
 * Test harness: a fresh in-memory better-sqlite3 DB behind the real
 * `betterSqliteExec` driver (SPEC §7.2 server executor), migrated to head.
 *
 * `better-sqlite3` is a devDependency, imported here (a test file) as a value;
 * `betterSqliteExec` itself only imports its *types*, so the shipped package
 * carries no runtime dependency on the native addon.
 */

import Database from "better-sqlite3";
import { betterSqliteExec } from "../src/exec/better-sqlite.js";
import { createDatabase, type Database as Db } from "../src/exec/drizzle.js";
import type { SqlExec } from "../src/exec/sql-exec.js";
import { runMigrations } from "../src/migrate.js";

export interface TestDb {
  readonly raw: Database.Database;
  readonly exec: SqlExec;
  readonly db: Db;
}

/** Create a migrated in-memory DB. FK enforcement on, matching production. */
export async function makeTestDb(): Promise<TestDb> {
  const raw = new Database(":memory:");
  raw.pragma("foreign_keys = ON");
  const exec = betterSqliteExec(raw);
  await runMigrations(exec);
  const db = createDatabase(exec);
  return { raw, exec, db };
}
