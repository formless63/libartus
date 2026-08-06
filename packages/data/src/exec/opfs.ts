/**
 * `opfsExec` — the web driver, backed by sqlocal over OPFS (SPEC §7.2).
 *
 * ⚠️ Runtime prerequisite: OPFS-backed SQLite needs cross-origin isolation
 * (COOP `same-origin` + COEP `require-corp`) so `SharedArrayBuffer` is
 * available. Those headers are configured in a separate task (M2-2, Vite dev +
 * nginx); until then, constructing an `opfsExec` at runtime will fail in the
 * browser. This module is import-safe and typechecks regardless — the
 * `SQLocal` worker is only spun up when the factory is actually called, so the
 * Node test-suite imports it freely without touching OPFS.
 */

import { SQLocal } from "sqlocal";
import type { SqlExec, SqlMethod } from "./sql-exec.js";

export interface OpfsExecOptions {
  /** OPFS file path for the database, e.g. `"libartus.sqlite3"`. */
  readonly databasePath: string;
}

/** An {@link SqlExec} that also exposes its underlying sqlocal client. */
export interface OpfsExec extends SqlExec {
  /** The sqlocal client — for `getDatabaseFile`, `destroy`, etc. */
  readonly sqlocal: SQLocal;
}

/**
 * Create the web executor. Requires a cross-origin-isolated context (see the
 * module note). Reads request sqlocal's `"values"` method so rows come back as
 * value-arrays — the shape the drizzle proxy expects.
 */
export function opfsExec(options: OpfsExecOptions): OpfsExec {
  const client = new SQLocal(options.databasePath);
  return {
    sqlocal: client,
    async run(sql: string, params: unknown[] = [], method?: SqlMethod) {
      if (method === "run") {
        await client.exec(sql, params, "run");
        return { rows: [] };
      }
      const { rows } = await client.exec(sql, params, "values");
      return { rows: rows as unknown[] };
    },
  };
}
