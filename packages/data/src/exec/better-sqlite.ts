/**
 * `betterSqliteExec` — the server driver (SPEC §7.2), and the executor the
 * package's own tests run against.
 *
 * `better-sqlite3` is a peer concern: this module imports only its *types*
 * (erased at build), so `packages/data` carries no runtime dependency on the
 * native addon. The caller constructs and owns the `Database` handle — the
 * server (`apps/server`) and the test harness both pass their own instance.
 */

import type BetterSqlite3 from "better-sqlite3";
import type { SqlExec, SqlMethod } from "./sql-exec.js";

/** better-sqlite3 accepts a narrow set of bind types; coerce the rest. */
function toBindable(params: readonly unknown[]): unknown[] {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === "boolean") return p ? 1 : 0;
    return p;
  });
}

/**
 * Wrap a live better-sqlite3 `Database` as a {@link SqlExec}.
 *
 * Reads use `.raw()` so rows come back as value-arrays (sqlite-proxy's required
 * shape); non-reader statements (DDL / INSERT without RETURNING) go through
 * `.run()`.
 */
export function betterSqliteExec(db: BetterSqlite3.Database): SqlExec {
  return {
    async run(sql: string, params: unknown[] = [], method?: SqlMethod) {
      const bind = toBindable(params);
      const stmt = db.prepare(sql);
      if (method === "run" || !stmt.reader) {
        stmt.run(...bind);
        return { rows: [] };
      }
      const rows = stmt.raw().all(...bind) as unknown[];
      return { rows };
    },
  };
}
