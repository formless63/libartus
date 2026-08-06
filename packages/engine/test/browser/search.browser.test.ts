/**
 * M1-7 — search against a *real* render (SPEC §13 M1: "search returns hits with
 * locators").
 *
 * `test/search.test.ts` proves what the book layer finds; the open question it
 * cannot answer is whether a hit's locator actually drives the renderer to the
 * hit. That matters because search reads sections through `createDocument()` —
 * a detached parse — while the renderer displays a *different* document object
 * for the same section, one the engine has re-published as a policy-carrying
 * `blob:` (SPEC §5.2) and that foliate has injected its own `<style>` elements
 * into. A CFI minted against the first must address the second, or search is
 * decorative. That equivalence is what this file asserts.
 */

import { describe, expect, it } from "vitest";
import type { SearchResult } from "../../src/types.js";
import { minimalEpubBytes } from "./support/fixtures.js";
import {
  markersOnPage,
  openReader,
  type Reader,
  requireContentDocument,
  resolveRange,
} from "./support/reader.js";

async function reader(): Promise<Reader> {
  return openReader(await minimalEpubBytes());
}

async function collect(
  results: AsyncIterable<SearchResult>,
): Promise<SearchResult[]> {
  const all: SearchResult[] = [];
  for await (const result of results) all.push(result);
  return all;
}

/** The one hit for a marker, which the fixture guarantees is unique. */
async function findMarker(r: Reader, marker: string): Promise<SearchResult> {
  const hits = await collect(r.host.search(marker));
  expect(hits).toHaveLength(1);
  const hit = hits[0];
  if (!hit) throw new Error(`no hit for ${marker}`);
  return hit;
}

describe("search on a rendered book (SPEC §13 M1)", () => {
  it("resolves a hit's locator against the live content document", async () => {
    const r = await reader();
    try {
      const hit = await findMarker(r, "[1.9]");
      expect(typeof hit.locator).toBe("string");

      // The CFI came from a detached parse; this reads it back out of the
      // document the sandboxed iframe is actually showing.
      const range = resolveRange(r.host, hit.locator as string);
      expect(range.toString()).toBe("[1.9]");
      expect(range.startContainer.ownerDocument).toBe(
        requireContentDocument(r.host),
      );
    } finally {
      await r.dispose();
    }
  });

  it("goTo(hit.locator) lands on the marked position", async () => {
    const r = await reader();
    try {
      // Deep enough into the section that the reader is nowhere near it.
      const hit = await findMarker(r, "[1.31]");
      expect(markersOnPage(r.host, r.last())).not.toContain("[1.31]");

      const landed = await r.perform(() => {
        void r.host.goTo(hit.locator);
      });

      expect(landed.section.current).toBe(0);
      expect(markersOnPage(r.host, landed)).toContain("[1.31]");
    } finally {
      await r.dispose();
    }
  }, 30000);

  it("crosses a section boundary to reach a hit", async () => {
    const r = await reader();
    try {
      const hit = await findMarker(r, "[2.18]");
      expect(hit.sectionIndex).toBe(1);

      const landed = await r.perform(() => {
        void r.host.goTo(hit.locator);
      });

      expect(landed.section.current).toBe(1);
      expect(markersOnPage(r.host, landed)).toContain("[2.18]");
      // The renderer really swapped documents, rather than scrolling on.
      expect(requireContentDocument(r.host).body.textContent).toContain(
        "[2.1]",
      );
    } finally {
      await r.dispose();
    }
  }, 30000);

  it("does not move the reader while searching", async () => {
    const r = await reader();
    try {
      // Turn once so the baseline is a settled position rather than the tail of
      // the initial layout flurry (`perform` returns only after a quiet period).
      const settled = await r.turn("next");
      const before = markersOnPage(r.host, settled);
      const relocations = r.relocations.length;

      const hits = await collect(r.host.search("truth universally"));
      expect(hits).toHaveLength(80);

      // Search parses sections off to the side, including the one on screen, so
      // the renderer neither moves nor re-emits.
      expect(r.relocations.length).toBe(relocations);
      expect(r.last().cfi).toBe(settled.cfi);
      expect(markersOnPage(r.host, r.last())).toEqual(before);
    } finally {
      await r.dispose();
    }
  }, 30000);
});
