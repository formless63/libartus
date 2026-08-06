/**
 * @endpaper/data — Drizzle schema, migrations, SqlExec drivers, repositories.
 *
 * One schema (`schema.ts`) drives three executors via `drizzle-orm/sqlite-proxy`:
 * `betterSqliteExec` (server), `opfsExec` (web / OPFS), `capacitorExec` (native,
 * M3 stub). Framework-free: imports nothing from ui/connectors/engine (SPEC §2).
 */

export const DATA_VERSION = "0.1.0";

export { betterSqliteExec } from "./exec/better-sqlite.js";
export {
  type CapacitorExecOptions,
  capacitorExec,
} from "./exec/capacitor.js";
export { createDatabase, type Database } from "./exec/drizzle.js";
export { type OpfsExec, type OpfsExecOptions, opfsExec } from "./exec/opfs.js";
// Driver contract, Drizzle wiring, and the three executors.
export type { SqlExec, SqlMethod } from "./exec/sql-exec.js";
// Migrations.
export { MIGRATIONS, type Migration, runMigrations } from "./migrate.js";
// Repositories.
export * from "./repositories/index.js";
// Schema tables + the assembled `schema` object (runtime values). Their static
// types (SourceKind, domain rows, etc.) are re-exported from `./types.js` below,
// so they are surfaced from exactly one place.
export {
  annotations,
  books,
  downloadQueue,
  files,
  panelCache,
  positions,
  schema,
  settings,
  sources,
} from "./schema.js";
// Domain types + the schema's type aliases (PanelRectJson, SourceKind, …).
export * from "./types.js";
