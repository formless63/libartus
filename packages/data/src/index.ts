/**
 * @endpaper/data — Drizzle schema, migrations, SqlExec drivers, repositories.
 * One schema, three executors (native sqlite / sqlocal OPFS / better-sqlite3).
 */

/** Minimal SQL executor interface all drivers implement (SPEC §7). */
export interface SqlExec {
  run(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
}

export const DATA_VERSION = "0.0.0";
