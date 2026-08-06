/**
 * Panelizer entry point — SPEC §5.3.
 *
 * Clean-room: implemented from the SPEC's step list alone. No panel-detection
 * source was read or ported (CLAUDE.md hard rule).
 *
 * Pure and DOM-free: `ImageDataLike` in, normalised rects out, so this is safe
 * to move into a worker without touching the call sites.
 */

import { buildInkMask } from "./mask.js";
import { filterAndMerge, readingOrder } from "./order.js";
import type {
  ImageDataLike,
  PanelizeOptions,
  PanelizeResult,
  PanelRect,
} from "./types.js";
import type { Region } from "./xy-cut.js";
import { xyCut } from "./xy-cut.js";

/**
 * Bump on any change to the algorithm or its defaults: it is half the
 * `panel_cache` key, so a stale entry from an older version must never be
 * served (SPEC §5.3 step 8).
 */
export const ALGO_VERSION = 1;

/** SPEC §5.3 defaults, in one place so {@link ALGO_VERSION} covers them too. */
export const PANELIZE_DEFAULTS = {
  mode: "ltr",
  maxEdge: 1200,
  threshold: 24,
  minGutter: 6,
  minAreaRatio: 0.02,
  maxAspect: 8,
  mergeOverlap: 0.3,
  rowOverlap: 0.5,
  minCoverage: 0.4,
} as const satisfies Required<PanelizeOptions>;

const FULL_PAGE: PanelRect = { x: 0, y: 0, width: 1, height: 1 };

function normalize(region: Region, width: number, height: number): PanelRect {
  return {
    x: region.x0 / width,
    y: region.y0 / height,
    width: (region.x1 - region.x0) / width,
    height: (region.y1 - region.y0) / height,
  };
}

/**
 * Detect comic panels in a decoded page.
 *
 * Returns panels in reading order, normalised to the *source* image so the
 * caller never has to know about the internal downscale. When the detector has
 * no confidence — no cut was taken, or the panels it found cover too little of
 * the page — it returns the whole page with `fallback: "full-page"` rather than
 * guessing (step 7); showing one correct full page beats showing wrong panels.
 */
export function panelize(
  image: ImageDataLike,
  options: PanelizeOptions = {},
): PanelizeResult {
  const settings = { ...PANELIZE_DEFAULTS, ...options };
  const { mode } = settings;
  const fallback: PanelizeResult = {
    panels: [FULL_PAGE],
    fallback: "full-page",
    mode,
    algoVersion: ALGO_VERSION,
  };

  if (image.width <= 0 || image.height <= 0) return fallback;

  const mask = buildInkMask(image, settings);
  const { regions, cuts } = xyCut({
    mask: mask.data,
    width: mask.width,
    height: mask.height,
    minGutter: settings.minGutter,
  });

  // Step 7, first half: nothing was ever split, so there is no panel structure
  // to report — a single splash page lands here, and full-page is the right
  // answer for it.
  if (cuts === 0) return fallback;

  const pageArea = mask.width * mask.height;
  const kept = filterAndMerge(regions, {
    pageArea,
    minAreaRatio: settings.minAreaRatio,
    maxAspect: settings.maxAspect,
    mergeOverlap: settings.mergeOverlap,
  });

  // Step 7, second half: coverage. Rects are disjoint-ish after merging, but
  // sum-of-areas can still exceed the page if two overlapped below the merge
  // threshold, so clamp rather than let it read as high confidence.
  const covered = kept.reduce(
    (sum, r) => sum + (r.x1 - r.x0) * (r.y1 - r.y0),
    0,
  );
  if (kept.length === 0 || covered / pageArea < settings.minCoverage) {
    return fallback;
  }

  const ordered = readingOrder(kept, mode, settings.rowOverlap);
  return {
    panels: ordered.map((region) => normalize(region, mask.width, mask.height)),
    mode,
    algoVersion: ALGO_VERSION,
  };
}
