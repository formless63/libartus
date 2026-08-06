/**
 * M1-9 — the SPEC §13 M1 acceptance criteria, asserted against a *real* render.
 *
 * Everything here was previously only inferred: `test/foliate-host.test.ts`
 * proves that relocation payloads and CFI resolution agree with each other, but
 * jsdom never upgrades foliate's custom elements, so nothing checked that the
 * renderer produces those payloads, that pagination moves, or that either flow
 * lays out at all. This file drives `FoliateHost.attach()` in Chromium and
 * reads position back out of the rendered document.
 *
 * Position is read through the relocation CFI, not off the screen: foliate lays
 * the whole section out in CSS columns inside an over-wide iframe and scrolls
 * the container, so geometry inside the content document describes the section
 * rather than the page. See `support/reader.ts`.
 */

import { describe, expect, it } from "vitest";
import type { Relocation } from "../../src/types.js";
import { minimalEpubBytes } from "./support/fixtures.js";
import {
  markerOrder,
  markers,
  markersOnPage,
  openReader,
  type Reader,
  requireContentDocument,
  resolveRange,
} from "./support/reader.js";

async function reader(): Promise<Reader> {
  return openReader(await minimalEpubBytes());
}

/** Turn pages until `predicate` holds, or give up. Returns the last position. */
async function turnUntil(
  r: Reader,
  predicate: (relocation: Relocation) => boolean,
  limit = 40,
): Promise<Relocation> {
  let relocation = r.last();
  for (let turn = 0; turn < limit && !predicate(relocation); turn++) {
    relocation = await r.turn("next");
  }
  if (!predicate(relocation)) throw new Error(`gave up after ${limit} turns`);
  return relocation;
}

describe("real render of fixtures/minimal.epub (SPEC §13 M1)", () => {
  it("paginates the first section and reports where it landed", async () => {
    const r = await reader();
    try {
      const doc = requireContentDocument(r.host);
      expect(doc.URL.startsWith("blob:")).toBe(true);
      expect(doc.body.textContent).toContain("[1.1]");

      // The renderer, not the test, produced this.
      const first = r.last();
      expect(first.cfi).toMatch(/^epubcfi\(/);
      expect(first.section).toEqual({ current: 0, total: 2 });
      expect(first.fraction).toBeGreaterThan(0);
      expect(first.fraction).toBeLessThan(1);
      expect(first.totalEstimate).toBeGreaterThan(0);

      // …and it describes a real page: consecutive markers from the top.
      const onPage = markersOnPage(r.host, first);
      expect(onPage.length).toBeGreaterThan(1);
      expect(onPage[0]).toBe("[1.1]");
      expect(new Set(onPage).size).toBe(onPage.length);
      expect(onPage.map((m) => markerOrder(m)[1])).toEqual(
        onPage.map((_, i) => i + 1),
      );
    } finally {
      await r.dispose();
    }
  });

  it("advances through the book with next() and comes back with prev()", async () => {
    const r = await reader();
    try {
      const page1 = r.last();
      const startMarkers = markersOnPage(r.host, page1);

      const page2 = await r.turn("next");
      const nextMarkers = markersOnPage(r.host, page2);

      // Position moved forward, and the text markers say by how much.
      expect(page2.cfi).not.toBe(page1.cfi);
      expect(page2.fraction).toBeGreaterThan(page1.fraction);
      expect(nextMarkers.length).toBeGreaterThan(0);
      expect(markerOrder(nextMarkers[0] as string)[1]).toBeGreaterThan(
        markerOrder(startMarkers[0] as string)[1],
      );
      // The page turn is contiguous: no text is skipped across the boundary.
      // Page 2 opens either on the paragraph page 1 ended in (it straddled the
      // break) or on its immediate successor (page 1 ended exactly at a
      // paragraph edge). *Which* one happens is font-metric dependent — the
      // boundary paragraph splits under this machine's Chromium but lands
      // exactly at the edge under CI's headless Chromium — so the invariant is
      // "adjacent, no gap", not the exact-split arithmetic.
      const [lastSection, lastParagraph] = markerOrder(
        startMarkers.at(-1) as string,
      );
      const [nextSection, nextParagraph] = markerOrder(
        nextMarkers[0] as string,
      );
      expect(nextSection).toBe(lastSection);
      expect(nextParagraph).toBeGreaterThanOrEqual(lastParagraph);
      expect(nextParagraph).toBeLessThanOrEqual(lastParagraph + 1);

      // prev() inverts next(): it returns to the exact page we started on, all
      // of it — the real round-trip invariant, captured rather than hardcoded.
      const back = await r.turn("prev");
      expect(back.fraction).toBeLessThan(page2.fraction);
      expect(markersOnPage(r.host, back)).toEqual(startMarkers);
    } finally {
      await r.dispose();
    }
  }, 30000);

  it("crosses a section boundary and keeps reporting the right section", async () => {
    const r = await reader();
    try {
      const relocation = await turnUntil(r, (rel) => rel.section.current === 1);

      expect(relocation.section).toEqual({ current: 1, total: 2 });
      // Section 2's markers are `[2.n]`, which is the only reason to trust the
      // renderer really swapped documents rather than scrolling further.
      expect(markersOnPage(r.host, relocation)[0]).toMatch(/^\[2\./);
      expect(requireContentDocument(r.host).body.textContent).toContain(
        "[2.1]",
      );
      expect(requireContentDocument(r.host).body.textContent).not.toContain(
        "[1.1]",
      );
    } finally {
      await r.dispose();
    }
  }, 30000);

  it("round-trips a renderer CFI through goTo (the M1 acceptance test)", async () => {
    const r = await reader();
    try {
      // Take a position a few pages in, from the renderer's own relocation.
      let target = r.last();
      for (let turn = 0; turn < 3; turn++) target = await r.turn("next");
      const targetCfi = target.cfi as string;
      const targetMarkers = markersOnPage(r.host, target);
      expect(targetMarkers.length).toBeGreaterThan(0);

      // Move away, far enough to be in a different section and a different doc.
      const elsewhere = await turnUntil(r, (rel) => rel.section.current === 1);
      expect(elsewhere.cfi).not.toBe(targetCfi);

      // …and come back by CFI alone.
      const returned = await r.perform(() => {
        void r.host.goTo(targetCfi);
      });

      expect(returned.section.current).toBe(0);
      expect(returned.cfi).toBe(targetCfi);
      expect(markersOnPage(r.host, returned)).toEqual(targetMarkers);
      expect(returned.fraction).toBeCloseTo(target.fraction, 10);
    } finally {
      await r.dispose();
    }
  }, 30000);

  it("resolves a stored CFI back to the same text after a reopen", async () => {
    const bytes = await minimalEpubBytes();
    const first = await openReader(bytes);
    let storedCfi: string;
    let storedMarkers: string[];
    try {
      let relocation = first.last();
      for (let turn = 0; turn < 2; turn++)
        relocation = await first.turn("next");
      storedCfi = relocation.cfi as string;
      storedMarkers = markersOnPage(first.host, relocation);
    } finally {
      await first.dispose();
    }

    const second = await openReader(bytes);
    try {
      const restored = await second.perform(() => {
        void second.host.goTo(storedCfi);
      });
      expect(restored.cfi).toBe(storedCfi);
      expect(markersOnPage(second.host, restored)).toEqual(storedMarkers);
    } finally {
      await second.dispose();
    }
  }, 30000);

  it("renders paginated flow as discrete pages", async () => {
    const r = await reader();
    try {
      expect(r.host.flow).toBe("paginated");
      const doc = requireContentDocument(r.host);

      // The paginator's marker: fixed-height CSS columns on <html>.
      const style = doc.documentElement.style;
      expect(style.getPropertyValue("column-width")).toMatch(/^\d+(\.\d+)?px$/);
      expect(style.getPropertyValue("height")).toMatch(/^\d+(\.\d+)?px$/);

      // A page is a strict subset of its section — that is what paginated means.
      const pageMarkers = markersOnPage(r.host, r.last());
      const sectionMarkers = markers(doc.body.textContent ?? "");
      expect(sectionMarkers.length).toBe(40);
      expect(pageMarkers.length).toBeLessThan(sectionMarkers.length);
      expect(pageMarkers.length).toBeGreaterThan(0);
    } finally {
      await r.dispose();
    }
  });

  it("renders scrolled flow as one continuous section", async () => {
    const r = await reader();
    try {
      const relocation = await r.perform(() => {
        r.host.setFlow("scrolled");
      });
      expect(r.host.flow).toBe("scrolled");

      const doc = requireContentDocument(r.host);
      expect(doc.documentElement.style.getPropertyValue("column-width")).toBe(
        "auto",
      );
      expect(doc.documentElement.style.getPropertyValue("height")).toBe("auto");

      // Content is laid out and taller than the viewport, so there is something
      // to scroll; and relocation still reports a resolvable position.
      expect(doc.body.getBoundingClientRect().height).toBeGreaterThan(800);
      expect(doc.body.textContent).toContain("[1.1]");
      expect(relocation.cfi).toMatch(/^epubcfi\(/);
      expect(
        resolveRange(r.host, relocation.cfi as string).toString().length,
      ).toBeGreaterThan(0);
      expect(markersOnPage(r.host, relocation).length).toBeGreaterThan(0);
    } finally {
      await r.dispose();
    }
  });

  it("keeps position when the flow changes under it", async () => {
    const r = await reader();
    try {
      let paginated = r.last();
      for (let turn = 0; turn < 3; turn++) paginated = await r.turn("next");
      const before = markersOnPage(r.host, paginated);

      const scrolled = await r.perform(() => {
        r.host.setFlow("scrolled");
      });

      expect(scrolled.section.current).toBe(paginated.section.current);
      // The paragraph the paginated page opened on is still on screen.
      expect(markersOnPage(r.host, scrolled)).toContain(before[0]);
    } finally {
      await r.dispose();
    }
  }, 30000);

  it("closes cleanly while a page load is still settling", async () => {
    // Regression: foliate's paginator queues a frame callback on every section
    // load and dereferences a view that `destroy()` nulls out, so an immediate
    // close threw an unhandled TypeError out of foliate (paginator.js:1148).
    // Vitest fails a run that produces unhandled errors, so this test *is* the
    // assertion; `FoliateHost.close()` drains the frame first.
    const r = await reader();
    r.host.next();
    await r.dispose();

    const r2 = await reader();
    await r2.dispose();

    // Reopening after a fast close still works.
    const r3 = await reader();
    try {
      expect(requireContentDocument(r3.host).body.textContent).toContain(
        "[1.1]",
      );
    } finally {
      await r3.dispose();
    }
  }, 30000);
});
