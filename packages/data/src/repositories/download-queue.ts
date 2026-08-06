/**
 * `download_queue` CRUD (SPEC §7.1). Consumed by the background downloader
 * (M2-8 web / M3 native).
 */

import { and, asc, eq } from "drizzle-orm";
import type { Database } from "../exec/drizzle.js";
import { downloadQueue } from "../schema.js";
import type { DownloadItem, DownloadState, NewDownloadItem } from "../types.js";

/** Add an item to the queue (or update in place when the id already exists). */
export async function enqueueDownload(
  db: Database,
  item: NewDownloadItem,
): Promise<void> {
  const { id, ...rest } = item;
  await db
    .insert(downloadQueue)
    .values(item)
    .onConflictDoUpdate({ target: downloadQueue.id, set: rest });
}

export async function getDownload(
  db: Database,
  id: string,
): Promise<DownloadItem | undefined> {
  return db.select().from(downloadQueue).where(eq(downloadQueue.id, id)).get();
}

/** List the queue oldest-first, optionally narrowed to one state. */
export async function listDownloads(
  db: Database,
  state?: DownloadState,
): Promise<DownloadItem[]> {
  const where =
    state !== undefined ? eq(downloadQueue.state, state) : undefined;
  return db
    .select()
    .from(downloadQueue)
    .where(where)
    .orderBy(asc(downloadQueue.createdAt))
    .all();
}

/** Patch progress/state fields; always bumps `updatedAt`. */
export async function updateDownload(
  db: Database,
  id: string,
  patch: Partial<
    Pick<DownloadItem, "state" | "bytesDone" | "bytesTotal" | "error">
  >,
): Promise<void> {
  await db
    .update(downloadQueue)
    .set({ ...patch, updatedAt: Date.now() })
    .where(eq(downloadQueue.id, id));
}

export async function removeDownload(db: Database, id: string): Promise<void> {
  await db.delete(downloadQueue).where(eq(downloadQueue.id, id));
}

/** Claim the oldest queued item — the downloader's "next job" primitive. */
export async function nextQueued(
  db: Database,
): Promise<DownloadItem | undefined> {
  return db
    .select()
    .from(downloadQueue)
    .where(and(eq(downloadQueue.state, "queued")))
    .orderBy(asc(downloadQueue.createdAt))
    .get();
}
