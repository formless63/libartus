/**
 * `capacitorExec` — the native (iOS/Android) driver over
 * `@capacitor-community/sqlite` (SPEC §7.2).
 *
 * Deferred to M3, when the Capacitor shells land. Documented stub only: the
 * signature is fixed here so callers can code against it, but the plugin is not
 * a dependency of `packages/data` yet and wiring it up (connection lifecycle,
 * `execute` vs `query`, result-column ordering) is M3 work.
 */

import type { SqlExec } from "./sql-exec.js";

export interface CapacitorExecOptions {
  /** Database name passed to `@capacitor-community/sqlite`. */
  readonly database: string;
}

/**
 * Not implemented until M3. Throws immediately so accidental use on native is
 * loud rather than silently broken.
 */
export function capacitorExec(_options: CapacitorExecOptions): SqlExec {
  throw new Error(
    "capacitorExec is not implemented until M3 (Capacitor shells). " +
      "Use opfsExec (web) or betterSqliteExec (server) for now.",
  );
}
