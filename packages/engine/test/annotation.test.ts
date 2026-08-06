/**
 * M1-7 — the annotation store and its colour gate (SPEC §5.1, §10.1).
 *
 * Painting needs a layout engine and is asserted in
 * `test/browser/highlight.browser.test.ts`. What belongs here is everything the
 * overlay depends on but does not require: that the host keeps the records the
 * overlay is replayed from, and that no value reaches an SVG attribute without
 * having been reduced to a literal CSS colour first.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FoliateHost } from "../src/foliate/foliate-host.js";
import {
  DEFAULT_HIGHLIGHT_COLOR,
  highlightColor,
  isSafeColor,
} from "../src/highlight.js";
import { PdfHost } from "../src/pdf/pdf-host.js";
import { type DomHandle, installDom } from "./dom.js";
import { EPUB_MIME, fixtureBytes, MINIMAL_EPUB } from "./fixtures.js";

let dom: DomHandle;

beforeAll(() => {
  dom = installDom();
});

afterAll(() => {
  dom.restore();
});

const CFI = "epubcfi(/6/4!/4/2,/1:0,/1:5)";

async function openEpub(): Promise<FoliateHost> {
  const host = new FoliateHost({ mime: EPUB_MIME });
  await host.open(await fixtureBytes(MINIMAL_EPUB));
  return host;
}

describe("highlight colour validation (SPEC §10.1)", () => {
  it("accepts literal CSS colours", () => {
    for (const color of [
      "#fc0",
      "#ffcc00",
      "#ffcc0080",
      "yellow",
      "rebeccapurple",
      "rgb(255, 204, 0)",
      "rgba(255, 204, 0, 0.4)",
      "hsl(45 100% 50%)",
      "oklch(0.7 0.15 90)",
      "  #ffcc00  ",
    ]) {
      expect(isSafeColor(color), color).toBe(true);
      expect(highlightColor(color)).toBe(color.trim());
    }
  });

  it("refuses anything that is not one, and falls back", () => {
    for (const color of [
      "",
      "url(javascript:alert(1))",
      "var(--x)",
      "red; fill: url(#x)",
      'red" onload="x',
      "rgb(0,0,0) /*",
      "#12",
      "#123456789",
      "expression(alert(1))",
      "attr(href)",
      "<script>",
    ]) {
      expect(isSafeColor(color), color).toBe(false);
      expect(highlightColor(color)).toBe(DEFAULT_HIGHLIGHT_COLOR);
    }
    expect(highlightColor(undefined)).toBe(DEFAULT_HIGHLIGHT_COLOR);
  });
});

describe("FoliateHost annotation store (SPEC §5.1)", () => {
  it("records annotations by id, in insertion order", async () => {
    const host = await openEpub();
    host.addAnnotation({ id: "b", cfi: CFI, color: "yellow" });
    host.addAnnotation({ id: "a", cfi: CFI });
    expect(host.annotationIds).toEqual(["b", "a"]);

    // Re-adding the same id updates in place rather than duplicating.
    host.addAnnotation({ id: "b", cfi: CFI, color: "cyan" });
    expect(host.annotationIds).toEqual(["b", "a"]);
  });

  it("removes by id and ignores ids it does not hold", async () => {
    const host = await openEpub();
    host.addAnnotation({ id: "a", cfi: CFI });
    host.removeAnnotation("nope");
    expect(host.annotationIds).toEqual(["a"]);
    host.removeAnnotation("a");
    expect(host.annotationIds).toEqual([]);
  });

  it("drops the store on close, and has no overlay without a renderer", async () => {
    const host = await openEpub();
    host.addAnnotation({ id: "a", cfi: CFI });
    expect(host.overlayElement).toBeNull();
    await host.close();
    expect(host.annotationIds).toEqual([]);
  });

  it("accepts annotations before a renderer exists", async () => {
    // The UI restores stored highlights as soon as the book opens; that must not
    // depend on attach() having happened, nor throw when it has not.
    const host = await openEpub();
    expect(() => {
      host.addAnnotation({ id: "a", cfi: CFI, color: "#ffcc00" });
    }).not.toThrow();
    expect(host.annotationIds).toEqual(["a"]);
  });
});

describe("PdfHost annotation store", () => {
  it("records and removes, pending a render layer", () => {
    const host = new PdfHost();
    host.addAnnotation({ id: "a", cfi: CFI });
    expect(host.annotationIds).toEqual(["a"]);
    host.removeAnnotation("a");
    expect(host.annotationIds).toEqual([]);
  });
});
