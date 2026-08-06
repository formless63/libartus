/**
 * M1-7 — the highlight overlay, painted (SPEC §13 M1: "highlight overlay
 * renders from stored CFI ranges").
 *
 * Two things make this only assertable in a browser. The overlay is SVG
 * positioned from `Range.getClientRects()`, which jsdom returns as zeros; and
 * foliate-js rebuilds the overlay from scratch on every section load, so
 * "highlights survive navigation" is a statement about a real renderer's
 * lifecycle, not about the host's bookkeeping.
 *
 * Ranges come from `search()` rather than being hand-built, which is also how
 * the reader will get them: a stored annotation is a CFI range and nothing
 * else. The geometry assertions compare the painted rectangles against the
 * rectangles of the live range, so "over the right text" is literal.
 */

import { describe, expect, it, vi } from "vitest";
import type { Annotation } from "../../src/types.js";
import { minimalEpubBytes } from "./support/fixtures.js";
import {
  markersOnPage,
  openReader,
  type Reader,
  resolveRange,
} from "./support/reader.js";

const COLOR = "#ffcc00";
const OTHER_COLOR = "rgb(0, 200, 255)";

async function reader(): Promise<Reader> {
  return openReader(await minimalEpubBytes());
}

/** The CFI range covering a fixture marker — a stored annotation's payload. */
async function cfiOf(r: Reader, marker: string): Promise<string> {
  for await (const hit of r.host.search(marker)) {
    if (typeof hit.locator === "string") return hit.locator;
  }
  throw new Error(`no CFI for ${marker}`);
}

/** Painted highlight groups, in paint order. */
function painted(r: Reader): SVGGElement[] {
  const overlay = r.host.overlayElement;
  return overlay ? [...overlay.querySelectorAll("g")] : [];
}

/** `addAnnotation` reaches the overlay asynchronously; wait for the paint. */
async function waitForPaint(r: Reader, count: number): Promise<SVGGElement[]> {
  await vi.waitFor(() => {
    expect(painted(r)).toHaveLength(count);
  });
  return painted(r);
}

/** The `<rect>`s of a group, as plain numbers. */
function rectsOf(group: SVGGElement): { x: number; y: number; w: number }[] {
  return [...group.querySelectorAll("rect")].map((rect) => ({
    x: Number(rect.getAttribute("x")),
    y: Number(rect.getAttribute("y")),
    w: Number(rect.getAttribute("width")),
  }));
}

function annotation(id: string, cfi: string, color: string): Annotation {
  return { id, cfi, color };
}

describe("highlight overlay (SPEC §13 M1)", () => {
  it("paints a stored CFI range over the text it covers", async () => {
    const r = await reader();
    try {
      const cfi = await cfiOf(r, "[1.4]");
      expect(painted(r)).toEqual([]);

      r.host.addAnnotation(annotation("a", cfi, COLOR));
      const [group] = await waitForPaint(r, 1);
      if (!group) throw new Error("nothing painted");

      // Drawn as SVG, in the requested colour, in the host document — never
      // inside the book's document (SPEC §5.2).
      expect(group.namespaceURI).toBe("http://www.w3.org/2000/svg");
      expect(group.getAttribute("fill")).toBe(COLOR);
      expect(r.host.overlayElement?.ownerDocument).toBe(document);

      // …and positioned exactly on the range it addresses.
      const live = resolveRange(r.host, cfi);
      expect(live.toString()).toBe("[1.4]");
      const expected = [...live.getClientRects()];
      const actual = rectsOf(group);
      expect(actual).toHaveLength(expected.length);
      expect(actual.length).toBeGreaterThan(0);
      for (const [i, rect] of actual.entries()) {
        const target = expected[i] as DOMRect;
        expect(rect.x).toBeCloseTo(target.left, 1);
        expect(rect.y).toBeCloseTo(target.top, 1);
        expect(rect.w).toBeCloseTo(target.width, 1);
        expect(rect.w).toBeGreaterThan(0);
      }
    } finally {
      await r.dispose();
    }
  }, 30000);

  it("paints several highlights independently and colour-codes them", async () => {
    const r = await reader();
    try {
      const first = await cfiOf(r, "[1.2]");
      const second = await cfiOf(r, "[1.6]");
      r.host.addAnnotation(annotation("a", first, COLOR));
      r.host.addAnnotation(annotation("b", second, OTHER_COLOR));

      const groups = await waitForPaint(r, 2);
      expect(groups.map((g) => g.getAttribute("fill"))).toEqual([
        COLOR,
        OTHER_COLOR,
      ]);
      // Different text, so different places on the page.
      expect(rectsOf(groups[0] as SVGGElement)[0]?.y).not.toBeCloseTo(
        rectsOf(groups[1] as SVGGElement)[0]?.y as number,
        1,
      );
    } finally {
      await r.dispose();
    }
  }, 30000);

  it("substitutes the default colour for anything that is not a CSS colour", async () => {
    // SPEC §10.1: annotations arrive over sync, so their colour is remote input
    // and is reduced to a literal colour before it reaches an SVG attribute.
    const r = await reader();
    try {
      const cfi = await cfiOf(r, "[1.3]");
      r.host.addAnnotation(annotation("a", cfi, 'red" onload="boom'));
      const [group] = await waitForPaint(r, 1);
      expect(group?.getAttribute("fill")).toBe("#ffd54f");
      expect(group?.outerHTML).not.toContain("onload");
    } finally {
      await r.dispose();
    }
  }, 30000);

  it("clears a highlight on removeAnnotation", async () => {
    const r = await reader();
    try {
      const cfi = await cfiOf(r, "[1.4]");
      r.host.addAnnotation(annotation("a", cfi, COLOR));
      await waitForPaint(r, 1);

      r.host.removeAnnotation("a");
      await waitForPaint(r, 0);
      expect(r.host.annotationIds).toEqual([]);

      // Removing an id the host does not hold leaves the rest alone.
      r.host.addAnnotation(annotation("b", cfi, COLOR));
      await waitForPaint(r, 1);
      r.host.removeAnnotation("ghost");
      expect(painted(r)).toHaveLength(1);
    } finally {
      await r.dispose();
    }
  }, 30000);

  it("keeps highlights across next() and prev() within a section", async () => {
    const r = await reader();
    try {
      const cfi = await cfiOf(r, "[1.3]");
      r.host.addAnnotation(annotation("a", cfi, COLOR));
      const before = rectsOf((await waitForPaint(r, 1))[0] as SVGGElement);

      await r.turn("next");
      expect(painted(r)).toHaveLength(1);

      const back = await r.turn("prev");
      expect(markersOnPage(r.host, back)).toContain("[1.3]");
      const after = rectsOf((await waitForPaint(r, 1))[0] as SVGGElement);
      expect(after).toEqual(before);
    } finally {
      await r.dispose();
    }
  }, 30000);

  it("repaints a highlight after its section is unloaded and reloaded", async () => {
    // The load-bearing case: foliate-js builds a *new* overlay per section load
    // and repopulates it with its own search results only, so a highlight is
    // gone for good unless the host replays its store on `create-overlay`.
    const r = await reader();
    try {
      const cfi = await cfiOf(r, "[1.5]");
      r.host.addAnnotation(annotation("a", cfi, COLOR));
      const before = rectsOf((await waitForPaint(r, 1))[0] as SVGGElement);

      // Leave for section 2 — a different document, and a fresh overlay that
      // this annotation does not belong to.
      const elsewhere = await cfiOf(r, "[2.1]");
      const away = await r.perform(() => {
        void r.host.goTo(elsewhere);
      });
      expect(away.section.current).toBe(1);
      expect(painted(r)).toHaveLength(0);
      expect(r.host.annotationIds).toEqual(["a"]);

      // …and come back.
      const home = await r.perform(() => {
        void r.host.goTo(cfi);
      });
      expect(home.section.current).toBe(0);
      const after = rectsOf((await waitForPaint(r, 1))[0] as SVGGElement);
      expect(after).toEqual(before);
    } finally {
      await r.dispose();
    }
  }, 40000);

  it("redraws highlights when the flow changes under them", async () => {
    const r = await reader();
    try {
      const cfi = await cfiOf(r, "[1.4]");
      r.host.addAnnotation(annotation("a", cfi, COLOR));
      const before = rectsOf((await waitForPaint(r, 1))[0] as SVGGElement);

      await r.perform(() => {
        r.host.setFlow("scrolled");
      });
      expect(r.host.flow).toBe("scrolled");

      // Still painted, still on its text — and the layout moved, so this is a
      // real redraw rather than a stale rectangle left behind.
      const group = (await waitForPaint(r, 1))[0] as SVGGElement;
      const live = [...resolveRange(r.host, cfi).getClientRects()];
      const after = rectsOf(group);
      expect(after).toHaveLength(live.length);
      expect(after[0]?.x).toBeCloseTo((live[0] as DOMRect).left, 1);
      expect(after[0]?.y).toBeCloseTo((live[0] as DOMRect).top, 1);
      expect(after).not.toEqual(before);
    } finally {
      await r.dispose();
    }
  }, 40000);
});
