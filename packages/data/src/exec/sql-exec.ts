/**
 * The single low-level driver contract (SPEC §7.2).
 *
 * Every platform provides one `SqlExec`; Drizzle is wired over it via
 * `drizzle-orm/sqlite-proxy`, so one schema drives three executors
 * (`capacitorExec`, `opfsExec`, `betterSqliteExec`).
 *
 * Row shape contract: for read statements, `rows` is an **array of column-value
 * arrays** (one inner array per row, values in column order) — exactly what the
 * sqlite-proxy driver consumes. For writes, `rows` is empty. Drivers must NOT
 * return row objects; the proxy would mis-map them.
 */

/** How Drizzle's sqlite-proxy wants a statement executed. */
export type SqlMethod = "run" | "all" | "values" | "get";

export interface SqlExec {
  /**
   * Execute one SQL statement.
   * @param sql    A single SQL statement.
   * @param params Positional bind params (`?` placeholders).
   * @param method Execution hint from the proxy. Drivers may treat `all`,
   *   `values` and `get` identically (return every matching row as a
   *   value-array); the drizzle adapter reshapes `get` to a single row.
   */
  run(
    sql: string,
    params?: unknown[],
    method?: SqlMethod,
  ): Promise<{ rows: unknown[] }>;
}
