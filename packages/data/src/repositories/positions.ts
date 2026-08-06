/**
 * `positions` — per-device reading position with last-write-wins semantics
 * (SPEC §7.3). Consumed by the reader (M2-10) and the sync client (M5).
 */

import { and, eq } from "drizzle-orm";
import type { Database } from "../exec/drizzle.js";
import { positions } from "../schema.js";
import type { NewPosition, Position } from "../types.js";

export async function getPosition(
  db: Database,
  bookId: string,
  device: string,
): Promise<Position | undefined> {
  return db
    .select()
    .from(positions)
    .where(and(eq(positions.bookId, bookId), eq(positions.device, device)))
    .get();
}

/** Every device's position for a book — for the "continue on device X" picker. */
export async function listPositions(
  db: Database,
  bookId: string,
): Promise<Position[]> {
  return db.select().from(positions).where(eq(positions.bookId, bookId)).all();
}

/**
 * Store a position, last-write-wins on `updatedAt` (SPEC §7.3). A stale write
 * (older-or-equal `updatedAt` than the stored row) is ignored, so replaying an
 * out-of-order sync payload never clobbers a newer local position.
 *
 * @returns the position now in the DB (the winner), stale-write or not.
 */
export async function putPosition(
  db: Database,
  position: NewPosition,
): Promise<Position> {
  const existing = await getPosition(db, position.bookId, position.device);
  if (existing && existing.updatedAt >= position.updatedAt) {
    return existing;
  }
  await db
    .insert(positions)
    .values(position)
    .onConflictDoUpdate({
      target: [positions.bookId, positions.device],
      set: {
        locator: position.locator,
        fraction: position.fraction,
        updatedAt: position.updatedAt,
      },
    });
  // Every positions column is NOT NULL without a default, so the insert value
  // is already a complete row.
  return position as Position;
}
