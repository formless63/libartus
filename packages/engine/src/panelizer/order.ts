/**
 * SPEC §5.3 steps 5–6: filter and merge candidate rects, then put them in
 * reading order.
 *
 * Works in scaled pixel space so aspect ratios mean what they say; the caller
 * normalises afterwards.
 */

import type { ReadingMode } from "./types.js";
import type { Region } from "./xy-cut.js";

const area = (r: Region): number => (r.x1 - r.x0) * (r.y1 - r.y0);

function intersectionArea(a: Region, b: Region): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return w > 0 && h > 0 ? w * h : 0;
}

function union(a: Region, b: Region): Region {
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
}

export interface FilterOptions {
  /** Total page area in scaled pixels. */
  readonly pageArea: number;
  readonly minAreaRatio: number;
  readonly maxAspect: number;
  readonly mergeOverlap: number;
}

/**
 * Step 5. Drop rects that are too small or too sliver-like, then merge any pair
 * whose overlap exceeds `mergeOverlap`.
 *
 * Overlap is measured against the *smaller* rect's area, which is the reading
 * that makes the rule do useful work: a caption box sitting inside a panel is
 * almost entirely covered even though it is a tiny share of the panel.
 */
export function filterAndMerge(
  regions: readonly Region[],
  options: FilterOptions,
): Region[] {
  const minArea = options.pageArea * options.minAreaRatio;
  const kept = regions.filter((region) => {
    const w = region.x1 - region.x0;
    const h = region.y1 - region.y0;
    if (w <= 0 || h <= 0) return false;
    if (w * h < minArea) return false;
    const aspect = w / h;
    return aspect >= 1 / options.maxAspect && aspect <= options.maxAspect;
  });

  // Merge to a fixpoint: a merged rect can newly overlap a third rect.
  const merged: Region[] = [];
  for (const region of kept) merged.push(region);
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < merged.length; i++) {
      for (let j = i + 1; j < merged.length; j++) {
        const a = merged[i] as Region;
        const b = merged[j] as Region;
        const overlap = intersectionArea(a, b);
        if (overlap === 0) continue;
        if (overlap / Math.min(area(a), area(b)) > options.mergeOverlap) {
          merged.splice(j, 1);
          merged[i] = union(a, b);
          changed = true;
          break outer;
        }
      }
    }
  }
  return merged;
}

/**
 * Step 6. Group into rows by vertical overlap, sort rows top→bottom, and sort
 * within a row by reading direction.
 *
 * Overlap is measured against the shorter of the two panels so that a tall
 * panel spanning two shorter ones does not swallow both into one row unless it
 * genuinely shares their band.
 */
export function readingOrder(
  regions: readonly Region[],
  mode: ReadingMode,
  rowOverlap: number,
): Region[] {
  const remaining = [...regions].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const rows: { top: number; members: Region[] }[] = [];

  while (remaining.length > 0) {
    const seed = remaining.shift() as Region;
    const members = [seed];
    let top = seed.y0;
    // Membership is measured against the seed, never against a growing band:
    // a widening band would let two genuinely separate tiers chain into one
    // row via a panel that straddles them.
    for (let i = 0; i < remaining.length; ) {
      const candidate = remaining[i] as Region;
      const overlap =
        Math.min(seed.y1, candidate.y1) - Math.max(seed.y0, candidate.y0);
      const shorter = Math.min(seed.y1 - seed.y0, candidate.y1 - candidate.y0);
      if (shorter > 0 && overlap / shorter >= rowOverlap) {
        members.push(candidate);
        top = Math.min(top, candidate.y0);
        remaining.splice(i, 1);
      } else {
        i++;
      }
    }
    members.sort((a, b) => (mode === "rtl" ? b.x0 - a.x0 : a.x0 - b.x0));
    rows.push({ top, members });
  }

  rows.sort((a, b) => a.top - b.top);
  return rows.flatMap((row) => row.members);
}
