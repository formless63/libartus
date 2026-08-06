/** `settings` key/value store with JSON values (SPEC §7.1). */

import { eq } from "drizzle-orm";
import type { Database } from "../exec/drizzle.js";
import { settings } from "../schema.js";
import type { Setting } from "../types.js";

/** Read a setting, typed by the caller. `undefined` when the key is unset. */
export async function getSetting<T = unknown>(
  db: Database,
  key: string,
): Promise<T | undefined> {
  const row = await db
    .select()
    .from(settings)
    .where(eq(settings.key, key))
    .get();
  return row?.value as T | undefined;
}

/** Upsert a setting value (any JSON-serialisable value). */
export async function setSetting(
  db: Database,
  key: string,
  value: unknown,
): Promise<void> {
  await db
    .insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } });
}

export async function deleteSetting(db: Database, key: string): Promise<void> {
  await db.delete(settings).where(eq(settings.key, key));
}

export async function listSettings(db: Database): Promise<Setting[]> {
  return db.select().from(settings).all();
}
