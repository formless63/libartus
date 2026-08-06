/**
 * Device DB bootstrap for the web shell (M2-7, SPEC §7.2). Wires the real OPFS
 * driver: `opfsExec` (sqlocal) → `runMigrations` at boot → a Drizzle `Database`.
 * The OPFS persistence guard runs first so the caller can surface a warning when
 * writes will silently land in the in-memory fallback (see `opfsGuard`).
 */

import {
  createDatabase,
  type Database,
  opfsExec,
  runMigrations,
} from "@libartus/data";
import { checkLiveOpfs, type OpfsStatus } from "./opfsGuard";

/** OPFS path for the library database. */
export const DEVICE_DB_PATH = "libartus.sqlite3";

export interface DeviceDbBoot {
  readonly db: Database;
  /** Whether on-disk persistence is actually available this session. */
  readonly opfs: OpfsStatus;
  /** Migration tags applied by this boot (empty when already current). */
  readonly applied: readonly string[];
}

/**
 * Open the device database and bring it to the latest schema.
 *
 * Even when the OPFS guard fails we still open the driver and migrate: sqlocal
 * falls back to `:memory:`, so the app stays usable for the session while the
 * caller shows the guard's warning. We never pretend the data is durable.
 */
export async function bootstrapDeviceDb(
  path: string = DEVICE_DB_PATH,
): Promise<DeviceDbBoot> {
  const opfs = checkLiveOpfs();
  const exec = opfsExec({ databasePath: path });
  const applied = await runMigrations(exec);
  const db = createDatabase(exec);
  return { db, opfs, applied };
}
