/** `sources` CRUD (SPEC §7.1). Consumed by the settings UI (M2-9). */

import { eq } from "drizzle-orm";
import type { Database } from "../exec/drizzle.js";
import { sources } from "../schema.js";
import type { NewSource, Source } from "../types.js";

/** Insert a source, or update it in place when the id already exists. */
export async function upsertSource(
  db: Database,
  source: NewSource,
): Promise<void> {
  const { id, ...rest } = source;
  await db
    .insert(sources)
    .values(source)
    .onConflictDoUpdate({ target: sources.id, set: rest });
}

export async function getSource(
  db: Database,
  id: string,
): Promise<Source | undefined> {
  return db.select().from(sources).where(eq(sources.id, id)).get();
}

export async function listSources(db: Database): Promise<Source[]> {
  return db.select().from(sources).orderBy(sources.name).all();
}

export async function deleteSource(db: Database, id: string): Promise<void> {
  await db.delete(sources).where(eq(sources.id, id));
}
