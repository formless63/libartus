/**
 * Native sync surface (SPEC §7.3): positions and annotations, addressed by
 * `bookKey` = the client-computed SHA-256 of the file. The server treats that
 * digest as the row's `bookId` — it never needs the catalogue UUID, since every
 * client addresses a book by its content hash. Conflict policy is last-write-
 * wins on `updatedAt`, enforced inside the `@libartus/data` repositories;
 * deletes are tombstones (`deletedAt`) so the deletion itself replicates.
 */

import {
  type Database,
  listAnnotations,
  listPositions,
  type NewAnnotation,
  type NewPosition,
  putPosition,
  softDeleteAnnotation,
  upsertAnnotation,
} from "@libartus/data";
import { Hono } from "hono";
import type { AppEnv } from "../app.js";
import type { ServerStore } from "../store.js";

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** Build the `/api/v1` router. Auth is applied by the caller. */
export function syncRoutes(db: Database, store: ServerStore): Hono<AppEnv> {
  const r = new Hono<AppEnv>();

  // ── positions ───────────────────────────────────────────────────────────

  r.get("/positions/:bookKey", async (c) => {
    const bookKey = c.req.param("bookKey");
    const positions = await listPositions(db, bookKey);
    const latest = positions.reduce<(typeof positions)[number] | null>(
      (best, p) => (best === null || p.updatedAt > best.updatedAt ? p : best),
      null,
    );
    return c.json({ bookKey, latest, positions });
  });

  r.put("/positions/:bookKey", async (c) => {
    const bookKey = c.req.param("bookKey");
    const body = (await c.req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body.device !== "string") {
      return c.json({ error: "device is required" }, 400);
    }
    if (!isFiniteNumber(body.updatedAt) || !isFiniteNumber(body.fraction)) {
      return c.json({ error: "fraction and updatedAt must be numbers" }, 400);
    }
    if (typeof body.locator !== "object" || body.locator === null) {
      return c.json({ error: "locator must be an object" }, 400);
    }
    const next: NewPosition = {
      bookId: bookKey,
      device: body.device,
      locator: body.locator as NewPosition["locator"],
      fraction: body.fraction,
      updatedAt: body.updatedAt,
    };
    const winner = await putPosition(db, next);
    // Optional digest alias so the kosync surface can reach the same book.
    if (typeof body.partialMd5 === "string" && body.partialMd5.length > 0) {
      store.upsertAlias(bookKey, body.partialMd5);
    }
    return c.json(winner);
  });

  // ── annotations ─────────────────────────────────────────────────────────

  // Tombstones ARE returned (includeDeleted) so a peer learns of deletions.
  r.get("/annotations/:bookKey", async (c) => {
    const bookKey = c.req.param("bookKey");
    const rows = await listAnnotations(db, bookKey, { includeDeleted: true });
    return c.json({ bookKey, annotations: rows });
  });

  r.put("/annotations/:bookKey", async (c) => {
    const bookKey = c.req.param("bookKey");
    const parsed = await c.req.json().catch(() => null);
    const items: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
    const accepted: string[] = [];
    for (const raw of items) {
      if (!raw || typeof raw !== "object") {
        return c.json({ error: "annotation must be an object" }, 400);
      }
      const a = raw as Record<string, unknown>;
      if (
        typeof a.id !== "string" ||
        (a.type !== "highlight" && a.type !== "bookmark")
      ) {
        return c.json({ error: "id and type are required" }, 400);
      }
      if (!isFiniteNumber(a.createdAt) || !isFiniteNumber(a.updatedAt)) {
        return c.json(
          { error: "createdAt and updatedAt must be numbers" },
          400,
        );
      }
      const ann: NewAnnotation = {
        id: a.id,
        bookId: bookKey, // server addresses by content hash, not catalogue id
        type: a.type,
        cfiRange: typeof a.cfiRange === "string" ? a.cfiRange : null,
        locator: (a.locator ?? null) as NewAnnotation["locator"],
        color: typeof a.color === "string" ? a.color : null,
        note: typeof a.note === "string" ? a.note : null,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
        deletedAt: isFiniteNumber(a.deletedAt) ? a.deletedAt : null,
      };
      await upsertAnnotation(db, ann); // LWW inside the repo
      accepted.push(ann.id);
    }
    return c.json({ bookKey, accepted });
  });

  // Soft-delete (tombstone) a single annotation by id.
  r.delete("/annotations/:bookKey/:id", async (c) => {
    const id = c.req.param("id");
    const at = Date.now();
    await softDeleteAnnotation(db, id, at);
    return c.json({ id, deletedAt: at });
  });

  return r;
}
