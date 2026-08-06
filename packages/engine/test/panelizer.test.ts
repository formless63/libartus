/**
 * SPEC §5.3 acceptance: `fixtures/synthetic-panels.cbz` vs
 * `fixtures/panels-ground-truth.json` — every panel matched at IoU ≥ 0.85,
 * reading order exact in both directions, p6 allowed to fall back but never
 * allowed to be wrong.
 *
 * Pages are read through the guarded zip layer (`openArchive`), not a raw
 * unzip, so the acceptance path exercises the SPEC §10.1 guards too.
 */

import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import type { PanelRect } from "../src/panelizer/index.js";
import { panelize } from "../src/panelizer/index.js";
import { openArchive } from "../src/zip/index.js";
import { fixtureBytes, fixturePath, SYNTHETIC_PANELS_CBZ } from "./fixtures.js";
import { decodePng } from "./png.js";

interface GroundTruth {
  readonly image_size: readonly [number, number];
  readonly pages: Readonly<
    Record<
      string,
      {
        readonly panels: readonly (readonly number[])[];
        readonly order_ltr: readonly number[];
        readonly order_rtl: readonly number[];
      }
    >
  >;
}

/** Ground-truth panels are `[x, y, w, h]` normalised to the page. */
function toRect(values: readonly number[]): PanelRect {
  return {
    x: values[0] ?? 0,
    y: values[1] ?? 0,
    width: values[2] ?? 0,
    height: values[3] ?? 0,
  };
}

function iou(a: PanelRect, b: PanelRect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  const inter = w > 0 && h > 0 ? w * h : 0;
  const union = a.width * a.height + b.width * b.height - inter;
  return union <= 0 ? 0 : inter / union;
}

const groundTruth: GroundTruth = JSON.parse(
  await readFile(fixturePath("panels-ground-truth.json"), "utf8"),
) as GroundTruth;

const archive = openArchive(await fixtureBytes(SYNTHETIC_PANELS_CBZ));
const pages = new Map(
  archive.names.map((name) => {
    const bytes = archive.read(name);
    if (!bytes) throw new Error(`missing page ${name}`);
    return [name, decodePng(bytes)];
  }),
);

const IOU_FLOOR = 0.85;

describe("panelizer acceptance (SPEC §5.3)", () => {
  it("reads every ground-truth page out of the guarded archive", () => {
    expect([...pages.keys()].sort()).toEqual(
      Object.keys(groundTruth.pages).sort(),
    );
    for (const image of pages.values()) {
      expect([image.width, image.height]).toEqual([...groundTruth.image_size]);
    }
  });

  // p1–p5 are the pages the SPEC requires exact results on. p1 is a single
  // splash panel: the detector takes no cut there and reports the full page,
  // which still clears the IoU floor against the one ground-truth panel — the
  // SPEC's step-7 rule and its p1 expectation agree by construction.
  for (const page of ["p1.png", "p2.png", "p3.png", "p4.png", "p5.png"]) {
    const expected = groundTruth.pages[page];
    if (!expected) throw new Error(`no ground truth for ${page}`);

    for (const mode of ["ltr", "rtl"] as const) {
      const order = mode === "ltr" ? expected.order_ltr : expected.order_rtl;

      it(`${page} matches ground truth in ${mode} order`, () => {
        const image = pages.get(page);
        if (!image) throw new Error(`no page ${page}`);
        const result = panelize(image, { mode });

        expect(result.panels).toHaveLength(order.length);
        order.forEach((groundTruthIndex, position) => {
          const truth = toRect(
            expected.panels[groundTruthIndex] as readonly number[],
          );
          const found = result.panels[position] as PanelRect;
          expect(
            iou(found, truth),
            `${page} ${mode} position ${position} → gt panel ${groundTruthIndex}`,
          ).toBeGreaterThanOrEqual(IOU_FLOOR);
        });
      });
    }
  }

  // p6 has thin gutters on an off-white page. The SPEC lets it fall back, but
  // never lets it be wrong: either the full page, or panels that match.
  for (const mode of ["ltr", "rtl"] as const) {
    it(`p6.png either falls back or is exactly right (${mode})`, () => {
      const image = pages.get("p6.png");
      const expected = groundTruth.pages["p6.png"];
      if (!image || !expected) throw new Error("no p6 ground truth");
      const result = panelize(image, { mode });

      if (result.fallback === "full-page") {
        expect(result.panels).toEqual([{ x: 0, y: 0, width: 1, height: 1 }]);
        return;
      }

      const order = mode === "ltr" ? expected.order_ltr : expected.order_rtl;
      expect(result.panels).toHaveLength(order.length);
      order.forEach((groundTruthIndex, position) => {
        const truth = toRect(
          expected.panels[groundTruthIndex] as readonly number[],
        );
        expect(
          iou(result.panels[position] as PanelRect, truth),
          `p6 ${mode} position ${position}`,
        ).toBeGreaterThanOrEqual(IOU_FLOOR);
      });
    });
  }
});
