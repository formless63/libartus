/**
 * SPEC §5.3 step 4: recursive XY-cut over the ink mask.
 *
 * Each region is first trimmed to its ink bounding box (so the page margin is
 * never mistaken for a gutter), then split at interior runs of ink-free
 * rows/columns at least `minGutter` wide. The axis alternates on each level of
 * recursion; a region that cannot be split on either axis is a leaf.
 */

/** Half-open region in scaled pixel space. */
export interface Region {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** Axis a cut is taken along: `"y"` stacks regions vertically, `"x"` side by side. */
export type Axis = "x" | "y";

export interface XyCutInput {
  readonly mask: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly minGutter: number;
}

export interface XyCutResult {
  /** Leaf regions, in XY-cut traversal order (not yet reading order). */
  readonly regions: readonly Region[];
  /** How many splits were taken. Zero means "no structure found" (step 7). */
  readonly cuts: number;
}

function rowProfile(input: XyCutInput, region: Region): Uint32Array {
  const { mask, width } = input;
  const profile = new Uint32Array(region.y1 - region.y0);
  for (let y = region.y0; y < region.y1; y++) {
    let count = 0;
    const row = y * width;
    for (let x = region.x0; x < region.x1; x++) count += mask[row + x] ?? 0;
    profile[y - region.y0] = count;
  }
  return profile;
}

function columnProfile(input: XyCutInput, region: Region): Uint32Array {
  const { mask, width } = input;
  const profile = new Uint32Array(region.x1 - region.x0);
  for (let y = region.y0; y < region.y1; y++) {
    const row = y * width;
    for (let x = region.x0; x < region.x1; x++) {
      if (mask[row + x])
        profile[x - region.x0] = (profile[x - region.x0] ?? 0) + 1;
    }
  }
  return profile;
}

/** First and last non-zero index of a profile, or `null` when it is all zero. */
function inkSpan(profile: Uint32Array): [number, number] | null {
  let first = -1;
  let last = -1;
  for (let i = 0; i < profile.length; i++) {
    if ((profile[i] ?? 0) > 0) {
      if (first < 0) first = i;
      last = i;
    }
  }
  return first < 0 ? null : [first, last];
}

/**
 * Shrink a region to the bounding box of the ink inside it, or `null` when the
 * region is empty. Trimming before splitting is what keeps page margins from
 * being read as gutters and producing empty leaves.
 */
export function trim(input: XyCutInput, region: Region): Region | null {
  const rows = inkSpan(rowProfile(input, region));
  if (!rows) return null;
  const y0 = region.y0 + rows[0];
  const y1 = region.y0 + rows[1] + 1;
  const columns = inkSpan(columnProfile(input, { ...region, y0, y1 }));
  if (!columns) return null;
  return {
    x0: region.x0 + columns[0],
    y0,
    x1: region.x0 + columns[1] + 1,
    y1,
  };
}

/**
 * Interior runs of zero in a profile that are at least `minGutter` long.
 * A trimmed region has ink at both ends, so every run found here is interior.
 */
function valleys(profile: Uint32Array, minGutter: number): [number, number][] {
  const found: [number, number][] = [];
  let start = -1;
  for (let i = 0; i < profile.length; i++) {
    if ((profile[i] ?? 0) === 0) {
      if (start < 0) start = i;
    } else {
      if (start >= 0 && i - start >= minGutter) found.push([start, i]);
      start = -1;
    }
  }
  return found;
}

/** Split a trimmed region along `axis`. Returns `null` when there is no valley. */
function splitAlong(
  input: XyCutInput,
  region: Region,
  axis: Axis,
): Region[] | null {
  const profile =
    axis === "y" ? rowProfile(input, region) : columnProfile(input, region);
  const gaps = valleys(profile, input.minGutter);
  if (gaps.length === 0) return null;

  const origin = axis === "y" ? region.y0 : region.x0;
  const end = axis === "y" ? region.y1 : region.x1;
  const parts: Region[] = [];
  let cursor = origin;
  for (const [gapStart, gapEnd] of gaps) {
    const stop = origin + gapStart;
    if (stop > cursor) {
      parts.push(
        axis === "y"
          ? { ...region, y0: cursor, y1: stop }
          : { ...region, x0: cursor, x1: stop },
      );
    }
    cursor = origin + gapEnd;
  }
  if (end > cursor) {
    parts.push(
      axis === "y"
        ? { ...region, y0: cursor, y1: end }
        : { ...region, x0: cursor, x1: end },
    );
  }
  return parts.length > 1 ? parts : null;
}

/**
 * Recursive XY-cut. `startAxis` sets which projection is tried first; the axis
 * alternates as the recursion descends.
 */
export function xyCut(input: XyCutInput, startAxis: Axis = "y"): XyCutResult {
  const regions: Region[] = [];
  let cuts = 0;

  const other = (axis: Axis): Axis => (axis === "y" ? "x" : "y");

  const walk = (region: Region, axis: Axis, depth: number): void => {
    const trimmed = trim(input, region);
    if (!trimmed) return;
    // Bound recursion: a pathological mask (dithered scan) could otherwise
    // split into thousands of slivers before the step-5 filter sees them.
    if (depth >= 16) {
      regions.push(trimmed);
      return;
    }
    const primary = splitAlong(input, trimmed, axis);
    if (primary) {
      cuts++;
      for (const part of primary) walk(part, other(axis), depth + 1);
      return;
    }
    const secondary = splitAlong(input, trimmed, other(axis));
    if (secondary) {
      cuts++;
      for (const part of secondary) walk(part, axis, depth + 1);
      return;
    }
    regions.push(trimmed);
  };

  walk({ x0: 0, y0: 0, x1: input.width, y1: input.height }, startAxis, 0);
  return { regions, cuts };
}
