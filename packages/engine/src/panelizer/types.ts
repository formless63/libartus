/**
 * Panelizer types (SPEC §5.3).
 *
 * Deliberately DOM-free: the input is a structural `{width, height, data}`
 * triple rather than the DOM `ImageData` class, so the panelizer can run in a
 * worker (or in Node tests) with no `lib.dom` dependency. A real `ImageData` is
 * assignable to {@link ImageDataLike} without a cast.
 */

/** RGBA pixel buffer, row-major, 4 bytes per pixel. */
export interface ImageDataLike {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray | Uint8Array;
}

/** A panel, in coordinates normalised to the source image (0..1). */
export interface PanelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Reading direction used to order panels within a row (SPEC §5.3 step 6). */
export type ReadingMode = "ltr" | "rtl";

/** Tunables from SPEC §5.3. Defaults are the values the SPEC names. */
export interface PanelizeOptions {
  /** Reading direction for within-row ordering. Default `"ltr"`. */
  readonly mode?: ReadingMode;
  /** Longest edge of the working image, in pixels. Default 1200 (step 1). */
  readonly maxEdge?: number;
  /** Binarisation threshold `|px − bg| > τ`. Default 24 (step 2). */
  readonly threshold?: number;
  /** Minimum whitespace valley width, in scaled pixels. Default 6 (step 4). */
  readonly minGutter?: number;
  /** Minimum panel area as a share of the page. Default 0.02 (step 5). */
  readonly minAreaRatio?: number;
  /** Maximum panel aspect ratio, either orientation. Default 8 (step 5). */
  readonly maxAspect?: number;
  /** Overlap share above which two rects merge. Default 0.30 (step 5). */
  readonly mergeOverlap?: number;
  /** Vertical-overlap share that groups two panels into a row. Default 0.5. */
  readonly rowOverlap?: number;
  /** Page coverage below which detection is rejected. Default 0.40 (step 7). */
  readonly minCoverage?: number;
}

/** Result of {@link panelize}. */
export interface PanelizeResult {
  /**
   * Panels in reading order. When {@link PanelizeResult.fallback} is set this
   * is the single full-page rect, so callers can always render `panels`
   * unconditionally and treat `fallback` as a confidence signal.
   */
  readonly panels: readonly PanelRect[];
  /** Present when the detector had no confidence in its cut (step 7). */
  readonly fallback?: "full-page";
  /** Direction the panels were ordered for. */
  readonly mode: ReadingMode;
  /** Algorithm version the result was produced with; part of the cache key. */
  readonly algoVersion: number;
}
