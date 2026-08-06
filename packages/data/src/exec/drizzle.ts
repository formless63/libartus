/**
 * Wire Drizzle over any {@link SqlExec} via `drizzle-orm/sqlite-proxy`, so the
 * one schema in `schema.ts` runs against every driver (SPEC §7.2).
 */

import { drizzle } from "drizzle-orm/sqlite-proxy";
import { schema } from "../schema.js";
import type { SqlExec } from "./sql-exec.js";

/** A schema-typed Drizzle database backed by a {@link SqlExec}. */
export type Database = ReturnType<typeof createDatabase>;

/**
 * Build a Drizzle client over `exec`.
 *
 * The proxy callback forwards `(sql, params, method)` straight to the driver.
 * Drivers return every matching row as a value-array; for `method === "get"`
 * the proxy wants a single flat row, so we unwrap the first one here.
 */
export function createDatabase(exec: SqlExec) {
  return drizzle(
    async (sql, params, method) => {
      const { rows } = await exec.run(sql, params, method);
      if (method === "get") {
        // A single row as a value-array, or `undefined` on a miss — drizzle's
        // `mapGetResult` returns `undefined` for a falsy row. Coalescing to `[]`
        // here would make it try to map a zero-column row and throw.
        return { rows: rows[0] as unknown[] };
      }
      return { rows };
    },
    { schema },
  );
}
