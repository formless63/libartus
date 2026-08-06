/**
 * SPEC §5.3 steps 1–3: downscale → grayscale → background estimate → binarize
 * → morphological close.
 *
 * Output is an "ink mask": 1 where a pixel differs from the estimated page
 * background, 0 where it looks like gutter/paper. Everything downstream works
 * on that mask, in scaled pixel space.
 */

/** Binary ink mask in scaled space. */
export interface InkMask {
  readonly width: number;
  readonly height: number;
  /** One byte per pixel: 1 = ink, 0 = background. */
  readonly data: Uint8Array;
  /** Grey level the page background was estimated at (0..255). */
  readonly background: number;
  /** `scaledLength / sourceLength` — the step-1 downscale factor. */
  readonly scale: number;
}

/** Rec. 601 luma. Cheap, and panel borders are high-contrast regardless. */
function luma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * Step 1 + 2a: box-average the RGBA source down so the longest edge is at most
 * `maxEdge`, converting to grey in the same pass.
 *
 * Averaging (rather than nearest-neighbour sampling) matters: it keeps a
 * one-pixel panel border visible as a grey smear instead of letting it fall
 * between samples and vanish.
 */
export function toScaledGray(
  image: {
    width: number;
    height: number;
    data: Uint8ClampedArray | Uint8Array;
  },
  maxEdge: number,
): { width: number; height: number; data: Float32Array; scale: number } {
  const { width: sw, height: sh, data } = image;
  const scale = Math.min(1, maxEdge / Math.max(sw, sh));
  const width = Math.max(1, Math.round(sw * scale));
  const height = Math.max(1, Math.round(sh * scale));
  const out = new Float32Array(width * height);

  for (let y = 0; y < height; y++) {
    const y0 = Math.floor((y * sh) / height);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sh) / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * sw) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sw) / width));
      let sum = 0;
      let count = 0;
      for (let sy = y0; sy < y1; sy++) {
        let index = (sy * sw + x0) * 4;
        for (let sx = x0; sx < x1; sx++, index += 4) {
          sum += luma(
            data[index] ?? 0,
            data[index + 1] ?? 0,
            data[index + 2] ?? 0,
          );
          count++;
        }
      }
      out[y * width + x] = count === 0 ? 255 : sum / count;
    }
  }
  return { width, height, data: out, scale };
}

/**
 * Step 2b: estimate the page background as the modal grey of the border ring.
 *
 * A histogram of the outermost pixels, not a mean: a page whose border clips a
 * bleeding panel would have its mean dragged toward the panel, while the mode
 * still lands on the paper. This is what makes off-white gutters work without
 * a per-page threshold.
 */
export function estimateBackground(
  gray: { width: number; height: number; data: Float32Array },
  ringDepth = 2,
): number {
  const { width, height, data } = gray;
  const histogram = new Uint32Array(256);
  const depth = Math.max(1, Math.min(ringDepth, width >> 1, height >> 1));

  const add = (x: number, y: number): void => {
    const value = data[y * width + x];
    if (value !== undefined) {
      const bin = Math.min(255, Math.max(0, Math.round(value)));
      histogram[bin] = (histogram[bin] ?? 0) + 1;
    }
  };

  for (let d = 0; d < depth; d++) {
    for (let x = 0; x < width; x++) {
      add(x, d);
      add(x, height - 1 - d);
    }
    for (let y = 0; y < height; y++) {
      add(d, y);
      add(width - 1 - d, y);
    }
  }

  let best = 0;
  let bestCount = -1;
  for (let bin = 0; bin < 256; bin++) {
    const count = histogram[bin] ?? 0;
    if (count > bestCount) {
      bestCount = count;
      best = bin;
    }
  }
  return best;
}

/** Step 2c: `|px − bg| > τ` → ink. */
export function binarize(
  gray: { width: number; height: number; data: Float32Array },
  background: number,
  threshold: number,
): Uint8Array {
  const { data } = gray;
  const mask = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) {
    mask[i] = Math.abs((data[i] ?? 0) - background) > threshold ? 1 : 0;
  }
  return mask;
}

/**
 * 3×3 max (dilate) or min (erode) filter, applied separably.
 *
 * A square structuring element is separable for rank filters, so two 1-D
 * passes give the same result as the 2-D window at O(n) instead of O(9n).
 */
function morph(
  mask: Uint8Array,
  width: number,
  height: number,
  dilate: boolean,
): Uint8Array {
  const hit = dilate ? 1 : 0;
  const miss = dilate ? 0 : 1;

  const horizontal = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let value = miss;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        // Outside the image counts as background for dilation and as ink for
        // erosion, so neither operation invents structure at the border.
        const sample = nx < 0 || nx >= width ? miss : (mask[row + nx] ?? miss);
        if (sample === hit) {
          value = hit;
          break;
        }
      }
      horizontal[row + x] = value;
    }
  }

  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let value = miss;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        const sample =
          ny < 0 || ny >= height ? miss : (horizontal[ny * width + x] ?? miss);
        if (sample === hit) {
          value = hit;
          break;
        }
      }
      out[y * width + x] = value;
    }
  }
  return out;
}

/** Step 3: morphological close (dilate then erode), `iterations` times each. */
export function close(
  mask: Uint8Array,
  width: number,
  height: number,
  iterations = 2,
): Uint8Array {
  let current = mask;
  for (let i = 0; i < iterations; i++)
    current = morph(current, width, height, true);
  for (let i = 0; i < iterations; i++)
    current = morph(current, width, height, false);
  return current;
}

/** Run SPEC §5.3 steps 1–3 end to end. */
export function buildInkMask(
  image: {
    width: number;
    height: number;
    data: Uint8ClampedArray | Uint8Array;
  },
  options: { maxEdge: number; threshold: number },
): InkMask {
  const gray = toScaledGray(image, options.maxEdge);
  const background = estimateBackground(gray);
  const binary = binarize(gray, background, options.threshold);
  return {
    width: gray.width,
    height: gray.height,
    data: close(binary, gray.width, gray.height),
    background,
    scale: gray.scale,
  };
}
