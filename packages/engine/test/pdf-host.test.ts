/**
 * PdfHost — the layout-free half (SPEC §5.1).
 *
 * pdf.js parses and paginates without a canvas, so open/metadata/outline/
 * navigation/relocation are all assertable headlessly. Rasterising is not, and
 * is deliberately absent from both the implementation and this file.
 *
 * The PDF under test is synthesised (`test/pdf-fixture.ts`): `fixtures/` is
 * read-only and ships no PDF.
 */

import { afterEach, describe, expect, it } from "vitest";
import { createEngine, PDF_MIME } from "../src/create-engine.js";
import {
  EngineError,
  EngineNotReadyError,
  NotImplementedError,
} from "../src/errors.js";
import { PdfHost, SAFE_DOCUMENT_PARAMETERS } from "../src/pdf/index.js";
import type { Relocation } from "../src/types.js";
import { makePdf, makePdfFile } from "./pdf-fixture.js";

const open = async (
  host: PdfHost,
  options?: Parameters<typeof makePdf>[0],
): Promise<Awaited<ReturnType<PdfHost["open"]>>> => host.open(makePdf(options));

let host: PdfHost | null = null;

function newHost(): PdfHost {
  host = new PdfHost();
  return host;
}

afterEach(async () => {
  await host?.close();
  host = null;
});

describe("createEngine dispatch", () => {
  it("returns a PdfHost for application/pdf", () => {
    expect(createEngine(PDF_MIME)).toBeInstanceOf(PdfHost);
  });

  it("passes engine options through to the host", () => {
    const engine = createEngine(PDF_MIME, { allowRemoteResources: true });
    expect((engine as PdfHost).options.allowRemoteResources).toBe(true);
  });
});

describe("open", () => {
  it("reports page count, metadata and fixed layout", async () => {
    const handle = await open(newHost(), {
      pageCount: 4,
      title: "A Test PDF",
      author: "Endpaper",
      language: "fr",
    });
    expect(handle.sectionCount).toBe(4);
    expect(handle.title).toBe("A Test PDF");
    expect(handle.author).toBe("Endpaper");
    expect(handle.language).toBe("fr");
    expect(handle.fixedLayout).toBe(true);
    // pdf.js's fingerprint stands in for the EPUB identifier.
    expect(handle.identifier).toMatch(/^[0-9a-f]+$/);
  });

  it("accepts every BookSource shape", async () => {
    const bytes = makePdf({ pageCount: 2 });
    const copy = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;

    for (const source of [bytes, copy, makePdfFile({ pageCount: 2 })]) {
      const current = new PdfHost();
      expect((await current.open(source)).sectionCount).toBe(2);
      await current.close();
    }
  });

  it("does not detach a Uint8Array the caller still owns", async () => {
    const bytes = makePdf({ pageCount: 2 });
    await newHost().open(bytes);
    expect(bytes.byteLength).toBeGreaterThan(0);
    expect(bytes[0]).toBe("%".charCodeAt(0));
  });

  it("wraps a parse failure as an EngineError", async () => {
    await expect(newHost().open(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow(
      EngineError,
    );
  });

  it("resets to page 1 on every open", async () => {
    const current = newHost();
    await open(current, { pageCount: 5 });
    await current.goTo({ page: 4 });
    expect(current.page).toBe(4);
    await current.close();
    await open(current, { pageCount: 5 });
    expect(current.page).toBe(1);
  });
});

describe("guards before open", () => {
  it("throws EngineNotReadyError instead of guessing", async () => {
    const current = newHost();
    expect(() => current.relocationAt(1)).toThrow(EngineNotReadyError);
    await expect(current.resolvePage({ page: 1 })).rejects.toThrow(
      EngineNotReadyError,
    );
    expect(current.pageCount).toBe(0);
  });

  it("makes next/prev no-ops rather than errors", () => {
    const current = newHost();
    const seen: Relocation[] = [];
    current.on("relocate", (loc) => seen.push(loc));
    current.next();
    current.prev();
    expect(seen).toEqual([]);
  });
});

describe("navigation", () => {
  it("clamps at both ends without emitting a redundant relocation", async () => {
    const current = newHost();
    await open(current, { pageCount: 3 });
    const seen: Relocation[] = [];
    current.on("relocate", (loc) => seen.push(loc));

    current.prev(); // already on page 1
    expect(current.page).toBe(1);
    expect(seen).toHaveLength(0);

    current.next();
    current.next();
    current.next(); // past the end
    expect(current.page).toBe(3);
    expect(seen.map((loc) => loc.page)).toEqual([2, 3]);
  });

  it("resolves page, fraction and #page= locators", async () => {
    const current = newHost();
    await open(current, { pageCount: 4 });
    expect(await current.resolvePage({ page: 3 })).toBe(3);
    expect(await current.resolvePage("#page=2")).toBe(2);
    expect(await current.resolvePage("page=2")).toBe(2);
    // fraction bands: [0,.25)→1, [.25,.5)→2, … and 1.0 lands on the last page.
    expect(await current.resolvePage({ fraction: 0 })).toBe(1);
    expect(await current.resolvePage({ fraction: 0.25 })).toBe(2);
    expect(await current.resolvePage({ fraction: 0.6 })).toBe(3);
    expect(await current.resolvePage({ fraction: 1 })).toBe(4);
  });

  it("rejects locators outside the document", async () => {
    const current = newHost();
    await open(current, { pageCount: 3 });
    expect(await current.resolvePage({ page: 0 })).toBeNull();
    expect(await current.resolvePage({ page: 4 })).toBeNull();
    expect(await current.resolvePage({ page: 1.5 })).toBeNull();
    expect(await current.resolvePage("#page=9")).toBeNull();
    expect(await current.resolvePage("no-such-destination")).toBeNull();
    await expect(current.goTo({ page: 9 })).rejects.toThrow(EngineError);
    // A rejected goTo must not move the cursor.
    expect(current.page).toBe(1);
  });

  it("clamps a fraction outside 0..1", async () => {
    const current = newHost();
    await open(current, { pageCount: 3 });
    expect(await current.resolvePage({ fraction: -1 })).toBe(1);
    expect(await current.resolvePage({ fraction: 5 })).toBe(3);
    expect(await current.resolvePage({ fraction: Number.NaN })).toBeNull();
  });
});

describe("relocation payloads (SPEC §5.1)", () => {
  it("carries page, section and an exact total estimate", async () => {
    const current = newHost();
    await open(current, { pageCount: 4 });
    expect(current.relocationAt(1)).toEqual({
      page: 1,
      fraction: 0,
      section: { current: 0, total: 4 },
      totalEstimate: 4,
    });
    expect(current.relocationAt(3)).toEqual({
      page: 3,
      fraction: 0.5,
      section: { current: 2, total: 4 },
      totalEstimate: 4,
    });
  });

  it("omits cfi, because a PDF has no CFI", async () => {
    const current = newHost();
    await open(current, { pageCount: 2 });
    expect(current.relocationAt(2).cfi).toBeUndefined();
  });

  it("emits the same payload navigation produced, and round-trips via goTo", async () => {
    const current = newHost();
    await open(current, { pageCount: 6 });
    const seen: Relocation[] = [];
    const unsubscribe = current.on("relocate", (loc) => seen.push(loc));

    await current.goTo({ page: 4 });
    expect(seen).toEqual([current.relocationAt(4)]);

    // A stored relocation navigates back to exactly where it came from.
    const stored = seen[0] as Relocation;
    await current.goTo({ page: 1 });
    await current.goTo({ fraction: stored.fraction });
    expect(current.page).toBe(4);

    unsubscribe();
    current.next();
    expect(seen).toHaveLength(3);
  });

  it("increases monotonically across the document", async () => {
    const current = newHost();
    await open(current, { pageCount: 5 });
    const fractions = [1, 2, 3, 4, 5].map(
      (page) => current.relocationAt(page).fraction,
    );
    expect(fractions).toEqual([...fractions].sort((a, b) => a - b));
    expect(fractions[0]).toBe(0);
    expect(fractions[4]).toBeLessThan(1);
  });
});

describe("table of contents", () => {
  it("resolves outline destinations to goTo-able hrefs", async () => {
    const current = newHost();
    const handle = await open(current, { pageCount: 3, outline: true });
    expect(handle.toc).toEqual([
      { label: "Start", href: "#page=1", subitems: [] },
      { label: "End", href: "#page=3", subitems: [] },
    ]);

    const last = handle.toc[1];
    if (!last) throw new Error("no outline");
    await current.goTo(last.href);
    expect(current.page).toBe(3);
  });

  it("is empty for a document without an outline", async () => {
    expect((await open(newHost(), { pageCount: 2 })).toc).toEqual([]);
  });
});

describe("state that is stored but not yet rendered", () => {
  it("keeps flow and appearance across open/close", async () => {
    const current = newHost();
    current.setFlow("scrolled");
    current.setAppearance({ margin: 12 });
    current.setAppearance({ gap: 4 });
    await open(current, { pageCount: 2 });
    expect(current.flow).toBe("scrolled");
    expect(current.appearance).toEqual({ margin: 12, gap: 4 });
  });

  it("records annotations for a later render layer", async () => {
    const current = newHost();
    await open(current, { pageCount: 2 });
    current.addAnnotation({ id: "a", cfi: "#page=1" });
    current.addAnnotation({ id: "b", cfi: "#page=2" });
    current.removeAnnotation("a");
    current.removeAnnotation("missing");
    expect(current.annotationIds).toEqual(["b"]);
    await current.close();
    expect(current.annotationIds).toEqual([]);
  });

  it("declares search as unimplemented rather than silently returning nothing", async () => {
    const current = newHost();
    await open(current, { pageCount: 2 });
    expect(() => current.search("page")).toThrow(NotImplementedError);
  });
});

describe("SPEC §10.1 posture", () => {
  it("withholds every pdf.js setting that could execute or fetch", () => {
    expect(SAFE_DOCUMENT_PARAMETERS).toMatchObject({
      enableXfa: false,
      useWorkerFetch: false,
      useSystemFonts: false,
      stopAtErrors: true,
    });
    // No URL is configured, so pdf.js has nowhere to fetch cmaps or fonts from.
    const parameters: Record<string, unknown> = { ...SAFE_DOCUMENT_PARAMETERS };
    for (const key of ["cMapUrl", "standardFontDataUrl", "docBaseUrl"]) {
      expect(parameters[key]).toBeUndefined();
    }
  });
});
