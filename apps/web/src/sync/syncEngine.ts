/**
 * Client sync engine (M5-4, SPEC §7.3, §13 M5).
 *
 * Push local reading positions + annotations to the sync server and pull the
 * server's, so two clients converge. Every book is addressed by its content
 * digest (`bookKey` = SHA-256 of the file) — the same key the server uses and
 * the key the local `positions`/`annotations` rows are stored under, so the
 * merge is a straight per-key exchange.
 *
 * ── Conflict policy: LAST-WRITE-WINS per row (§7.3) ─────────────────────────
 * No CRDTs. For each key we PUSH then PULL:
 *   • push  — a locally-newer row overwrites the server's (server-side LWW in
 *             the repo). We push only THIS device's position row (we never write
 *             a foreign device's position locally, so only ours can be ahead of
 *             the server) and ALL local annotations including tombstones.
 *   • pull  — the server's rows are written locally through the repo, whose LWW
 *             keeps a locally-newer row and adopts a server-newer one. Because
 *             pull runs after push, the server already holds the merged maximum,
 *             so a single `syncBook` leaves this client at the converged state.
 * Annotation deletes replicate as `deletedAt` tombstones in both directions —
 * a tombstone is just a row with a newer `updatedAt`, so LWW carries it.
 *
 * The engine depends on a small {@link SyncRepo} port (local reads/writes) so it
 * is unit-testable with a fake repo; {@link dataSyncRepo} binds the port to the
 * real `@libartus/data` repositories.
 */

import {
  type Annotation,
  type Database,
  getSetting,
  listAnnotations,
  listBooks,
  listFilesByBook,
  listPositions,
  type NewAnnotation,
  type NewPosition,
  type Position,
  putPosition,
  setSetting,
  upsertAnnotation,
} from "@libartus/data";
import type { PushAnnotation, SyncClient } from "./syncClient.js";

/** `settings` key holding the epoch-ms timestamp of the last successful sync. */
export const LAST_SYNCED_SETTING_KEY = "sync-last-synced";

/**
 * Local-store port the engine needs. Small on purpose: the real adapter wires it
 * to `@libartus/data`, tests supply an in-memory fake. Every write goes through
 * a repo method that already enforces last-write-wins (§7.3).
 */
export interface SyncRepo {
  /** Distinct content digests (`bookKey`s) of all locally-known files. */
  listBookKeys(): Promise<string[]>;
  /** All local position rows for a book, every device. */
  listPositions(bookKey: string): Promise<Position[]>;
  /** Store a position (LWW on `updatedAt`). */
  putPosition(position: NewPosition): Promise<void>;
  /** All local annotations for a book, INCLUDING tombstones. */
  listAnnotations(bookKey: string): Promise<Annotation[]>;
  /** Store an annotation (LWW on `updatedAt`; tombstones honoured). */
  upsertAnnotation(annotation: NewAnnotation): Promise<void>;
}

/** Per-run counters, handy for surfacing "synced N books" and for tests. */
export interface SyncResult {
  readonly books: number;
  readonly positionsPushed: number;
  readonly positionsPulled: number;
  readonly annotationsPushed: number;
  readonly annotationsPulled: number;
}

/** Strip the server-derived `bookId` off a local annotation before pushing. */
function toPushAnnotation(a: Annotation): PushAnnotation {
  const { bookId: _bookId, ...rest } = a;
  return rest;
}

/**
 * Sync one book by its content digest. PUSH (this device's position + all local
 * annotations) then PULL (server rows into the local repo). LWW lives in the
 * repo and the server; this only orchestrates the exchange.
 */
export async function syncBook(
  client: SyncClient,
  repo: SyncRepo,
  bookKey: string,
  deviceId: string,
): Promise<Omit<SyncResult, "books">> {
  let positionsPushed = 0;
  let positionsPulled = 0;
  let annotationsPushed = 0;
  let annotationsPulled = 0;

  // ── positions ─────────────────────────────────────────────────────────
  const localPositions = await repo.listPositions(bookKey);
  // Push only OUR device's row: foreign-device rows only ever arrived here via
  // a pull, so they are already on the server and cannot be locally-newer.
  const own = localPositions.find((p) => p.device === deviceId);
  if (own) {
    await client.pushPosition(bookKey, {
      device: own.device,
      locator: own.locator,
      fraction: own.fraction,
      updatedAt: own.updatedAt,
    });
    positionsPushed += 1;
  }
  const remotePositions = await client.pullPositions(bookKey);
  for (const r of remotePositions) {
    await repo.putPosition({
      bookId: bookKey,
      device: r.device,
      locator: r.locator,
      fraction: r.fraction,
      updatedAt: r.updatedAt,
    });
    positionsPulled += 1;
  }

  // ── annotations ───────────────────────────────────────────────────────
  const localAnnotations = await repo.listAnnotations(bookKey);
  if (localAnnotations.length > 0) {
    await client.pushAnnotations(
      bookKey,
      localAnnotations.map(toPushAnnotation),
    );
    annotationsPushed += localAnnotations.length;
  }
  const remoteAnnotations = await client.pullAnnotations(bookKey);
  for (const r of remoteAnnotations) {
    await repo.upsertAnnotation({ ...toPushAnnotation(r), bookId: bookKey });
    annotationsPulled += 1;
  }

  return {
    positionsPushed,
    positionsPulled,
    annotationsPushed,
    annotationsPulled,
  };
}

/**
 * Sync every locally-known book. Iterates the distinct content digests and
 * `syncBook`s each. Pure with respect to `settings` — the caller records
 * "last synced" (see {@link setLastSyncedAt}) so a failed run leaves it alone.
 */
export async function syncAll(
  client: SyncClient,
  repo: SyncRepo,
  deviceId: string,
): Promise<SyncResult> {
  const bookKeys = await repo.listBookKeys();
  let books = 0;
  let positionsPushed = 0;
  let positionsPulled = 0;
  let annotationsPushed = 0;
  let annotationsPulled = 0;
  for (const bookKey of bookKeys) {
    const r = await syncBook(client, repo, bookKey, deviceId);
    books += 1;
    positionsPushed += r.positionsPushed;
    positionsPulled += r.positionsPulled;
    annotationsPushed += r.annotationsPushed;
    annotationsPulled += r.annotationsPulled;
  }
  return {
    books,
    positionsPushed,
    positionsPulled,
    annotationsPushed,
    annotationsPulled,
  };
}

/**
 * The real {@link SyncRepo}, bound to the `@libartus/data` repositories. The
 * `bookKey` is a file's full SHA-256 digest (§7.3); local positions/annotations
 * are stored under that same digest as their `bookId`, so a per-key exchange
 * needs no id translation.
 */
export function dataSyncRepo(db: Database): SyncRepo {
  return {
    async listBookKeys() {
      const books = await listBooks(db);
      const keys = new Set<string>();
      for (const book of books) {
        const files = await listFilesByBook(db, book.id);
        for (const file of files) keys.add(file.sha256);
      }
      return [...keys];
    },
    listPositions: (bookKey) => listPositions(db, bookKey),
    putPosition: async (position) => {
      await putPosition(db, position);
    },
    listAnnotations: (bookKey) =>
      listAnnotations(db, bookKey, { includeDeleted: true }),
    upsertAnnotation: (annotation) => upsertAnnotation(db, annotation),
  };
}

/** Read the last successful-sync timestamp (epoch ms), or `undefined`. */
export async function getLastSyncedAt(
  db: Database,
): Promise<number | undefined> {
  const value = await getSetting<number>(db, LAST_SYNCED_SETTING_KEY);
  return typeof value === "number" ? value : undefined;
}

/** Record a successful sync's timestamp. */
export async function setLastSyncedAt(
  db: Database,
  at: number = Date.now(),
): Promise<void> {
  await setSetting(db, LAST_SYNCED_SETTING_KEY, at);
}
