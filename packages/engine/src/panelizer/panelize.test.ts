/**
 * Unit tests for the SPEC §5.3 steps, on hand-built pages.
 *
 * The fixture acceptance run lives in `test/panelizer.test.ts`; this file pins
 * the individual rules so a regression says *which* step broke.
 */

import { describe, expect, it } from "vitest";
import { panelCacheKey } from "./cache.js";
import { binarize, buildInkMask, close, estimateBackground } from "./mask.js";
import { filterAndMerge, readingOrder } from "./order.js";
import { ALGO_VERSION, panelize } from "./panelize.js";
import type { ImageDataLike } from "./types.js";
import { type Region, trim, xyCut } from "./xy-cut.js";

interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Build a page: uniform background with solid dark boxes painted on it. */
function page(
  width: number,
  height: number,
  boxes: readonly Box[],
  background = 255,
  ink = 20,
): ImageDataLike {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = background;
    data[i * 4 + 1] = background;
    data[i * 4 + 2] = background;
    data[i * 4 + 3] = 255;
  }
  for (const box of boxes) {
    for (let y = box.y; y < box.y + box.h; y++) {
      for (let x = box.x; x < box.x + box.w; x++) {
        const index = (y * width + x) * 4;
        data[index] = ink;
        data[index + 1] = ink;
        data[index + 2] = ink;
      }
    }
  }
  return { width, height, data };
}

const region = (x0: number, y0: number, x1: number, y1: number): Region => ({
  x0,
  y0,
  x1,
  y1,
});

describe("background estimation (step 2)", () => {
  it("takes the modal border grey, not the mean", () => {
    // A dark bar bleeding off the left edge would drag a mean toward it; the
    // mode still reports the paper.
    const image = page(80, 80, [{ x: 0, y: 20, w: 30, h: 40 }], 244);
    const mask = buildInkMask(image, { maxEdge: 1200, threshold: 24 });
    expect(mask.background).toBe(244);
  });

  it("finds off-white paper so the threshold stays relative to it", () => {
    const image = page(60, 60, [{ x: 10, y: 10, w: 40, h: 40 }], 240, 200);
    const mask = buildInkMask(image, { maxEdge: 1200, threshold: 24 });
    // |200 − 240| = 40 > 24, so the panel is ink despite being light grey.
    expect(mask.background).toBe(240);
    expect(mask.data[30 * 60 + 30]).toBe(1);
    expect(mask.data[2 * 60 + 2]).toBe(0);
  });
});

describe("binarize + close (steps 2–3)", () => {
  it("seals a hairline gap in a panel border", () => {
    const width = 20;
    const height = 5;
    const gray = new Float32Array(width * height).fill(255);
    // A horizontal ink line with a 1px hole in the middle.
    for (let x = 0; x < width; x++) {
      if (x !== 10) gray[2 * width + x] = 0;
    }
    const source = { width, height, data: gray };
    const background = estimateBackground(source);
    const binary = binarize(source, background, 24);
    expect(binary[2 * width + 10]).toBe(0);
    const closed = close(binary, width, height, 2);
    expect(closed[2 * width + 10]).toBe(1);
  });
});

describe("xy-cut (step 4)", () => {
  const mask = (width: number, height: number, boxes: readonly Box[]) => {
    const data = new Uint8Array(width * height);
    for (const box of boxes) {
      for (let y = box.y; y < box.y + box.h; y++) {
        for (let x = box.x; x < box.x + box.w; x++) data[y * width + x] = 1;
      }
    }
    return { mask: data, width, height, minGutter: 6 };
  };

  it("trims a region to its ink, so margins are not read as gutters", () => {
    const input = mask(40, 40, [{ x: 8, y: 6, w: 20, h: 22 }]);
    expect(trim(input, region(0, 0, 40, 40))).toEqual(region(8, 6, 28, 28));
  });

  it("reports zero cuts for a single content block", () => {
    const input = mask(40, 40, [{ x: 8, y: 6, w: 20, h: 22 }]);
    const result = xyCut(input);
    expect(result.cuts).toBe(0);
    expect(result.regions).toHaveLength(1);
  });

  it("ignores valleys narrower than minGutter", () => {
    // 4px gutter, below the 6px floor: the two blocks stay one region.
    const input = mask(60, 30, [
      { x: 5, y: 5, w: 20, h: 20 },
      { x: 29, y: 5, w: 20, h: 20 },
    ]);
    const result = xyCut(input);
    expect(result.cuts).toBe(0);
    expect(result.regions).toEqual([region(5, 5, 49, 25)]);
  });

  it("alternates axes to split a 2x2 grid", () => {
    const input = mask(60, 60, [
      { x: 4, y: 4, w: 20, h: 20 },
      { x: 34, y: 4, w: 20, h: 20 },
      { x: 4, y: 34, w: 20, h: 20 },
      { x: 34, y: 34, w: 20, h: 20 },
    ]);
    const result = xyCut(input);
    expect(result.cuts).toBe(3); // one row cut + one column cut per row
    expect(result.regions).toHaveLength(4);
  });
});

describe("filter and merge (step 5)", () => {
  const options = {
    pageArea: 10_000,
    minAreaRatio: 0.02,
    maxAspect: 8,
    mergeOverlap: 0.3,
  };

  it("drops rects below the area floor", () => {
    const tiny = region(0, 0, 10, 10); // 100 px² = 1% of the page
    const big = region(20, 20, 80, 80);
    expect(filterAndMerge([tiny, big], options)).toEqual([big]);
  });

  it("drops slivers outside the aspect band", () => {
    const sliver = region(0, 0, 100, 5); // 20:1
    expect(filterAndMerge([sliver], options)).toEqual([]);
  });

  it("merges a rect mostly contained in another", () => {
    const outer = region(0, 0, 60, 60);
    const inner = region(10, 10, 30, 30);
    expect(filterAndMerge([outer, inner], options)).toEqual([outer]);
  });

  it("keeps neighbours that only graze each other", () => {
    const a = region(0, 0, 50, 50);
    const b = region(45, 0, 95, 50);
    expect(filterAndMerge([a, b], options)).toHaveLength(2);
  });
});

describe("reading order (step 6)", () => {
  // One full-width panel over two side-by-side panels: the p4 shape.
  const top = region(0, 0, 100, 40);
  const bottomLeft = region(0, 50, 60, 90);
  const bottomRight = region(65, 50, 100, 90);

  it("orders rows top→bottom, LTR within a row", () => {
    expect(readingOrder([bottomRight, top, bottomLeft], "ltr", 0.5)).toEqual([
      top,
      bottomLeft,
      bottomRight,
    ]);
  });

  it("mirrors within-row order for RTL", () => {
    expect(readingOrder([bottomRight, top, bottomLeft], "rtl", 0.5)).toEqual([
      top,
      bottomRight,
      bottomLeft,
    ]);
  });

  it("does not group panels that barely overlap vertically", () => {
    const a = region(0, 0, 40, 100);
    const b = region(50, 80, 90, 180);
    expect(readingOrder([b, a], "ltr", 0.5)).toEqual([a, b]);
  });
});

describe("panelize (steps 1, 7)", () => {
  it("falls back to full page when no cut is taken", () => {
    const result = panelize(page(200, 300, [{ x: 10, y: 10, w: 180, h: 280 }]));
    expect(result.fallback).toBe("full-page");
    expect(result.panels).toEqual([{ x: 0, y: 0, width: 1, height: 1 }]);
  });

  it("falls back when the panels found cover too little of the page", () => {
    // Two small blocks in opposite corners: cuts happen, coverage is ~13%.
    const result = panelize(
      page(200, 200, [
        { x: 4, y: 4, w: 60, h: 60 },
        { x: 136, y: 136, w: 60, h: 60 },
      ]),
    );
    expect(result.fallback).toBe("full-page");
  });

  it("returns normalised rects in reading order for a 2x2 page", () => {
    const result = panelize(
      page(200, 200, [
        { x: 5, y: 5, w: 85, h: 85 },
        { x: 110, y: 5, w: 85, h: 85 },
        { x: 5, y: 110, w: 85, h: 85 },
        { x: 110, y: 110, w: 85, h: 85 },
      ]),
    );
    expect(result.fallback).toBeUndefined();
    expect(result.algoVersion).toBe(ALGO_VERSION);
    expect(result.panels).toHaveLength(4);
    for (const panel of result.panels) {
      expect(panel.x).toBeGreaterThanOrEqual(0);
      expect(panel.y).toBeGreaterThanOrEqual(0);
      expect(panel.x + panel.width).toBeLessThanOrEqual(1);
      expect(panel.y + panel.height).toBeLessThanOrEqual(1);
    }
    // Reading order: top-left, top-right, bottom-left, bottom-right.
    expect(result.panels.map((p) => [p.x < 0.5, p.y < 0.5])).toEqual([
      [true, true],
      [false, true],
      [true, false],
      [false, false],
    ]);
  });

  it("keeps coordinates in source space when the image is downscaled", () => {
    const boxes = [
      { x: 100, y: 100, w: 1000, h: 700 },
      { x: 100, y: 900, w: 1000, h: 700 },
    ];
    const small = panelize(page(1200, 1700, boxes));
    const large = panelize(page(2400, 3400, boxes.map(scaleBox)), {
      maxEdge: 1200,
    });
    expect(large.panels).toHaveLength(small.panels.length);
    large.panels.forEach((panel, index) => {
      const reference = small.panels[index];
      if (!reference) throw new Error("missing reference panel");
      expect(panel.x).toBeCloseTo(reference.x, 2);
      expect(panel.width).toBeCloseTo(reference.width, 2);
    });
  });

  it("treats an empty image as a fallback rather than throwing", () => {
    expect(
      panelize({ width: 0, height: 0, data: new Uint8ClampedArray() }),
    ).toMatchObject({ fallback: "full-page" });
  });
});

function scaleBox(box: Box): Box {
  return { x: box.x * 2, y: box.y * 2, w: box.w * 2, h: box.h * 2 };
}

describe("panel cache key (step 8)", () => {
  it("is sha256 of the encoded bytes plus the algorithm version", async () => {
    const key = await panelCacheKey(new Uint8Array([1, 2, 3]));
    expect(key).toMatch(/^[0-9a-f]{64}:\d+$/);
    expect(key.endsWith(`:${ALGO_VERSION}`)).toBe(true);
  });

  it("differs for different image bytes", async () => {
    const a = await panelCacheKey(new Uint8Array([1, 2, 3]));
    const b = await panelCacheKey(new Uint8Array([1, 2, 4]));
    expect(a).not.toBe(b);
  });

  it("keys the same bytes identically regardless of buffer offset", async () => {
    const backing = new Uint8Array([9, 9, 1, 2, 3]);
    const view = backing.subarray(2);
    expect(await panelCacheKey(view)).toBe(
      await panelCacheKey(new Uint8Array([1, 2, 3])),
    );
  });
});
