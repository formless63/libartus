/**
 * Boot-time migration runner (SPEC §7.2). Applies any committed migrations not
 * yet recorded in the tracking table, over a raw {@link SqlExec} — no Drizzle,
 * no filesystem, so it runs identically at device boot, web boot and server
 * boot.
 *
 * Migrations are bundled into {@link MIGRATIONS} from the committed SQL by
 * `scripts/bundle-migrations.mjs`; the runner splits nothing and trusts that
 * ordering.
 */

import type { SqlExec } from "./exec/sql-exec.js";
import { MIGRATIONS } from "./migrations.generated.js";

const TRACKING_TABLE = "_endpaper_migrations";

/**
 * Ensure the DB is at the latest schema. Idempotent: already-applied
 * migrations are skipped, so calling it on every boot is cheap and safe.
 *
 * @returns the tags applied by *this* call (empty when already current).
 */
export async function runMigrations(exec: SqlExec): Promise<string[]> {
  await exec.run(
    `CREATE TABLE IF NOT EXISTS ${TRACKING_TABLE} (tag TEXT PRIMARY KEY NOT NULL, applied_at INTEGER NOT NULL)`,
    [],
    "run",
  );

  const { rows } = await exec.run(
    `SELECT tag FROM ${TRACKING_TABLE}`,
    [],
    "values",
  );
  const applied = new Set(
    rows.map((row) => (Array.isArray(row) ? row[0] : row) as string),
  );

  const newlyApplied: string[] = [];
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.tag)) continue;
    for (const statement of migration.statements) {
      await exec.run(statement, [], "run");
    }
    await exec.run(
      `INSERT INTO ${TRACKING_TABLE} (tag, applied_at) VALUES (?, ?)`,
      [migration.tag, Date.now()],
      "run",
    );
    newlyApplied.push(migration.tag);
  }
  return newlyApplied;
}

export type { Migration } from "./migrations.generated.js";
export { MIGRATIONS } from "./migrations.generated.js";
