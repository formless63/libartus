/**
 * M1-9 — `PdfHost` against the browser build of pdf.js.
 *
 * The node suite exercises the *legacy* build: `src/pdf/pdfjs.ts` picks it when
 * `DOMMatrix` is absent, and under Node it always is. A browser has `DOMMatrix`,
 * so the app actually ships the modern build with a real `Worker` behind it —
 * a different module, a different parsing path, and the one place a bundler
 * misconfiguration (worker URL, `import.meta.url` rewriting) would show up.
 * Nothing tested that until now.
 *
 * There is still no render layer to test (SPEC §5.2 puts rasterisation inside
 * the sandboxed frame; see the OPEN note in `test/pdf-host.test.ts`), so this
 * is open, metadata, page navigation and relocation — the same contract, on the
 * build users get.
 */

import { describe, expect, it } from "vitest";
import { createEngine, PDF_MIME } from "../../src/create-engine.js";
import { PdfHost } from "../../src/pdf/index.js";
import type { Relocation } from "../../src/types.js";
import { makePdf } from "../pdf-fixture.js";

async function openPdf(
  options?: Parameters<typeof makePdf>[0],
): Promise<{ host: PdfHost; relocations: Relocation[] }> {
  const host = new PdfHost();
  const relocations: Relocation[] = [];
  host.on("relocate", (relocation) => relocations.push(relocation));
  await host.open(makePdf(options));
  return { host, relocations };
}

describe("PdfHost on the browser build of pdf.js (SPEC §5.1)", () => {
  it("takes the modern build, and parses a document with it", async () => {
    // The precondition that makes this file worth running at all.
    expect(typeof globalThis.DOMMatrix).toBe("function");

    const { host } = await openPdf();
    try {
      expect(createEngine(PDF_MIME)).toBeInstanceOf(PdfHost);
      expect(host.pageCount).toBe(3);
      expect(host.document).not.toBeNull();
      // A real worker parsed this, not the main thread's fake one.
      const page = await host.document?.getPage(1);
      expect(page?.getViewport({ scale: 1 }).width).toBeGreaterThan(0);
      const text = await page?.getTextContent();
      expect(text?.items.length).toBeGreaterThan(0);
    } finally {
      await host.close();
    }
  }, 30000);

  it("navigates pages and reports each move", async () => {
    const { host, relocations } = await openPdf();
    try {
      expect(host.page).toBe(1);

      host.next();
      expect(host.page).toBe(2);
      host.next();
      expect(host.page).toBe(3);
      // Past the end is a no-op, not an error or a wrap.
      host.next();
      expect(host.page).toBe(3);

      host.prev();
      expect(host.page).toBe(2);

      const pages = relocations.map((relocation) => relocation.page);
      expect(pages).toEqual([2, 3, 2]);
      for (const relocation of relocations) {
        expect(relocation.cfi).toBeUndefined();
        expect(relocation.section.total).toBe(3);
        expect(relocation.fraction).toBeGreaterThanOrEqual(0);
        expect(relocation.fraction).toBeLessThan(1);
      }
    } finally {
      await host.close();
    }
  }, 30000);

  it("round-trips a stored page locator through goTo", async () => {
    const { host, relocations } = await openPdf();
    try {
      await host.goTo({ page: 3 });
      expect(host.page).toBe(3);
      expect(relocations.at(-1)?.page).toBe(3);

      const stored = relocations.at(-1) as Relocation;
      await host.goTo({ page: 1 });
      expect(host.page).toBe(1);

      await host.goTo({ page: stored.page as number });
      expect(host.page).toBe(3);
      expect(relocations.at(-1)?.fraction).toBe(stored.fraction);
    } finally {
      await host.close();
    }
  }, 30000);

  it("closes without leaving the worker running", async () => {
    const { host } = await openPdf();
    await host.close();
    expect(host.document).toBeNull();
    expect(host.pageCount).toBe(0);

    // A second open on a fresh host still works after the first was torn down.
    const again = await openPdf();
    try {
      expect(again.host.pageCount).toBe(3);
    } finally {
      await again.host.close();
    }
  }, 30000);
});
