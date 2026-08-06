/**
 * `panel_cache` — persistence for the engine's panel-detection results
 * (SPEC §7.1, parking-lot P-5). The engine computes the cache key as
 * `sha256(imageBytes):ALGO_VERSION` but must not import `packages/data`; this
 * repo is the other half, splitting/joining that key into the table's
 * `(imageHash, algoVersion)` PK.
 */

import { and, eq } from "drizzle-orm";
import type { Database } from "../exec/drizzle.js";
import { panelCache } from "../schema.js";
import type { PanelCacheEntry, PanelRectJson } from "../types.js";

/** Split an engine `sha256:ALGO_VERSION` key into its table PK parts. */
export function parsePanelKey(key: string): {
  imageHash: string;
  algoVersion: number;
} {
  const sep = key.lastIndexOf(":");
  if (sep < 0) {
    throw new Error(`invalid panel cache key: ${key}`);
  }
  return {
    imageHash: key.slice(0, sep),
    algoVersion: Number(key.slice(sep + 1)),
  };
}

/** Read cached rects for an engine cache key, or `undefined` on a miss. */
export async function getPanelCache(
  db: Database,
  key: string,
): Promise<PanelCacheEntry | undefined> {
  const { imageHash, algoVersion } = parsePanelKey(key);
  return db
    .select()
    .from(panelCache)
    .where(
      and(
        eq(panelCache.imageHash, imageHash),
        eq(panelCache.algoVersion, algoVersion),
      ),
    )
    .get();
}

/** Store rects for an engine cache key (idempotent on the `(hash, algo)` PK). */
export async function putPanelCache(
  db: Database,
  key: string,
  rects: PanelRectJson[],
): Promise<void> {
  const { imageHash, algoVersion } = parsePanelKey(key);
  await db
    .insert(panelCache)
    .values({ imageHash, algoVersion, rects, createdAt: Date.now() })
    .onConflictDoUpdate({
      target: [panelCache.imageHash, panelCache.algoVersion],
      set: { rects },
    });
}
