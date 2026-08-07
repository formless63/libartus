/**
 * Stable per-device identifier (M5-4, SPEC §7.1/§7.3).
 *
 * `positions` are keyed by `(bookId, device)` and sync resolves conflicts
 * last-write-wins per row (§7.3), so each device needs a stable id to own its
 * own position row. We mint one UUID the first time it is needed and persist it
 * in the `settings` table; every later call returns the same value.
 *
 * This id is NOT a secret and NOT a credential — it only distinguishes this
 * device's position row from another device's. It is never sent as auth.
 */

import type { Database } from "@libartus/data";
import { getSetting, setSetting } from "@libartus/data";

/** `settings` key holding this device's stable sync id. */
export const DEVICE_ID_SETTING_KEY = "device-id";

/**
 * Read this device's stable id, minting and persisting one on first use. The
 * `uuid` factory is injectable for deterministic tests; it defaults to
 * `crypto.randomUUID`.
 */
export async function getDeviceId(
  db: Database,
  uuid: () => string = () => crypto.randomUUID(),
): Promise<string> {
  const existing = await getSetting<string>(db, DEVICE_ID_SETTING_KEY);
  if (typeof existing === "string" && existing.trim() !== "") {
    return existing;
  }
  const id = uuid();
  await setSetting(db, DEVICE_ID_SETTING_KEY, id);
  return id;
}
