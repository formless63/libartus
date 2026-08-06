/**
 * M1-1 — FoliateHost spike (SPEC §5.1, §13 M1).
 *
 * Covers what is exercisable without a layout engine: opening
 * `fixtures/minimal.epub`, both flows, and the acceptance-critical property
 * that relocation CFIs round-trip through `goTo`'s resolution. jsdom has no
 * layout, so `attach()`-driven pagination is not asserted here — see the gap
 * note at the bottom of this file.
 */

import { unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEngine } from "../src/create-engine.js";
import { EngineNotReadyError, UnsupportedFormatError } from "../src/errors.js";
import { FoliateHost } from "../src/foliate/foliate-host.js";
import { compareCfi, isCfi } from "../src/foliate/locator.js";
import { toFoliateFile } from "../src/foliate/source.js";
import { ArchiveError, scanArchive } from "../src/zip/index.js";
import { type DomHandle, installDom } from "./dom.js";
import {
  CBZ_MIME,
  EPUB_MIME,
  fixtureBytes,
  MINIMAL_EPUB,
  SYNTHETIC_PANELS_CBZ,
} from "./fixtures.js";
import { compressibleBytes, underReportingZip } from "./hostile-zip.js";

let dom: DomHandle;

beforeAll(() => {
  dom = installDom();
});

afterAll(() => {
  dom.restore();
});

async function openEpub(): Promise<FoliateHost> {
  const host = new FoliateHost({ mime: EPUB_MIME });
  await host.open(await fixtureBytes(MINIMAL_EPUB));
  return host;
}

/** Marker text `[section.paragraph]` the fixture puts at the start of each <p>. */
function markerAt(
  document: Document,
  id: string,
): { node: Text; marker: string } {
  const element = document.getElementById(id);
  if (!element) throw new Error(`fixture paragraph ${id} not found`);
  const node = element.firstChild as Text;
  const marker = node.data.slice(0, node.data.indexOf("]") + 1);
  return { node, marker };
}

describe("createEngine (SPEC §5.1)", () => {
  it("returns a FoliateHost for the formats foliate-js owns", () => {
    expect(createEngine(EPUB_MIME)).toBeInstanceOf(FoliateHost);
    expect(createEngine(CBZ_MIME)).toBeInstanceOf(FoliateHost);
  });

  it("rejects unknown MIME types instead of guessing", () => {
    expect(() => createEngine("text/plain")).toThrowError(
      UnsupportedFormatError,
    );
  });

  it("refuses engine calls before open()", () => {
    const host = createEngine(EPUB_MIME) as FoliateHost;

    expect(() => host.resolveLocator("epubcfi(/6/2)")).toThrowError(
      EngineNotReadyError,
    );
    expect(() => host.relocationAt(0)).toThrowError(EngineNotReadyError);
  });
});

describe("FoliateHost.open on fixtures/minimal.epub", () => {
  it("exposes the publication metadata as a BookHandle", async () => {
    const host = new FoliateHost({ mime: EPUB_MIME });

    const handle = await host.open(await fixtureBytes(MINIMAL_EPUB));

    expect(handle).toMatchObject({
      identifier: "urn:uuid:0f1e2d3c-0000-4000-8000-endpaperfix1",
      title: "Endpaper Minimal Fixture",
      author: "Public Domain",
      language: "en",
      sectionCount: 2,
      fixedLayout: false,
    });
    expect(handle.toc.map((item) => item.label)).toEqual([
      "Chapter 1",
      "Chapter 2",
    ]);
    await host.close();
  });

  it("accepts a File source as well as raw bytes", async () => {
    const bytes = await fixtureBytes(MINIMAL_EPUB);
    const host = new FoliateHost({ mime: EPUB_MIME });

    const handle = await host.open(
      new File([bytes], MINIMAL_EPUB, { type: EPUB_MIME }),
    );

    expect(handle.sectionCount).toBe(2);
    await host.close();
  });

  it("runs the SPEC §10.1 archive guards before foliate-js sees the file", async () => {
    const host = new FoliateHost({
      mime: EPUB_MIME,
      archiveLimits: { maxEntries: 2 },
    });

    await expect(
      host.open(await fixtureBytes(MINIMAL_EPUB)),
    ).rejects.toThrowError(expect.objectContaining({ code: "entry-cap" }));
  });

  it("rejects a non-archive payload as malformed", async () => {
    const host = new FoliateHost({ mime: EPUB_MIME });

    await expect(
      host.open(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00])),
    ).rejects.toThrowError(ArchiveError);
  });

  it("opens synthetic-panels.cbz as a six-page fixed-layout book", async () => {
    const host = new FoliateHost({ mime: CBZ_MIME });

    const handle = await host.open(await fixtureBytes(SYNTHETIC_PANELS_CBZ));

    expect(handle.sectionCount).toBe(6);
    expect(handle.fixedLayout).toBe(true);
    expect(handle.toc.map((item) => item.href)).toEqual([
      "p1.png",
      "p2.png",
      "p3.png",
      "p4.png",
      "p5.png",
      "p6.png",
    ]);
    await host.close();
  });
});

/**
 * M1-8 finding 2: the EPUB/CBZ path is the only one that actually decompresses,
 * and it decompresses inside foliate-js's vendored zip.js, which has no caps.
 * Checking the central directory therefore bounded nothing an attacker could
 * not simply lie about — so the archive is now inflated under the guards and
 * re-encoded before foliate is handed anything.
 */
describe("toFoliateFile — §10.1 caps on the path that decompresses", () => {
  const bombEpub = (): Uint8Array<ArrayBuffer> =>
    underReportingZip(
      {
        mimetype: new TextEncoder().encode("application/epub+zip"),
        "OEBPS/pad.bin": compressibleBytes(8 * 1_048_576),
      },
      { "OEBPS/pad.bin": 32 },
    );

  it("refuses an archive that under-reports its uncompressed sizes", async () => {
    const host = new FoliateHost({ mime: EPUB_MIME });

    await expect(host.open(bombEpub())).rejects.toThrowError(
      expect.objectContaining({ code: "ratio-cap" }),
    );
  });

  it("still refuses it when only the byte cap is in play", async () => {
    await expect(
      toFoliateFile(bombEpub(), EPUB_MIME, {
        maxTotalBytes: 1_048_576,
        maxCompressionRatio: 1e9,
      }),
    ).rejects.toThrowError(expect.objectContaining({ code: "size-cap" }));
  });

  it("hands foliate-js a stored archive, so there is nothing left to inflate", async () => {
    const file = await toFoliateFile(
      await fixtureBytes(MINIMAL_EPUB),
      EPUB_MIME,
    );
    const bytes = new Uint8Array(await file.arrayBuffer());
    const entries = unzipSync(bytes);

    // Every declared size is a size we counted, and every entry is stored.
    for (const entry of scanArchive(bytes)) {
      expect(entries[entry.name]?.length).toBe(entry.size);
    }
    expect(new TextDecoder().decode(entries["mimetype"])).toBe(
      "application/epub+zip",
    );
    // Deflated input, stored output: the repack really happened.
    expect(bytes.length).toBeGreaterThan(
      (await fixtureBytes(MINIMAL_EPUB)).length,
    );
  });

  it("leaves a non-zip payload alone", async () => {
    const mobi = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04]);

    const file = await toFoliateFile(mobi, "application/x-mobipocket-ebook");

    expect(new Uint8Array(await file.arrayBuffer())).toEqual(mobi);
    expect(file.name).toBe("book.mobi");
  });
});

describe("FoliateHost.setFlow (SPEC §5.1)", () => {
  it("defaults to paginated and accepts both flows", async () => {
    const host = await openEpub();

    expect(host.flow).toBe("paginated");
    host.setFlow("scrolled");
    expect(host.flow).toBe("scrolled");
    host.setFlow("paginated");
    expect(host.flow).toBe("paginated");
    await host.close();
  });

  it("keeps flow and appearance across close/open so preference is sticky", async () => {
    const host = await openEpub();
    host.setFlow("scrolled");
    host.setAppearance({ fontSize: 18, margin: 24 });

    await host.close();
    await host.open(await fixtureBytes(MINIMAL_EPUB));

    expect(host.flow).toBe("scrolled");
    expect(host.appearance).toMatchObject({ fontSize: 18, margin: 24 });
    await host.close();
  });

  it("merges successive appearance updates", async () => {
    const host = await openEpub();

    host.setAppearance({ fontSize: 16 });
    host.setAppearance({ lineHeight: 1.6 });

    expect(host.appearance).toEqual({ fontSize: 16, lineHeight: 1.6 });
    await host.close();
  });
});

describe("relocation CFIs round-trip through goTo (SPEC §13 M1)", () => {
  it.each([
    { flow: "paginated" as const, section: 0, paragraph: "p1-7" },
    { flow: "scrolled" as const, section: 0, paragraph: "p1-7" },
    { flow: "paginated" as const, section: 1, paragraph: "p2-13" },
    { flow: "scrolled" as const, section: 1, paragraph: "p2-13" },
  ])(
    "$flow: a relocation at $paragraph resolves back to the same [n.i] marker",
    async ({ flow, section, paragraph }) => {
      const host = await openEpub();
      host.setFlow(flow);
      const document = await host.book?.sections[section]?.createDocument?.();
      if (!document) throw new Error("fixture section has no document");
      const { node, marker } = markerAt(document, paragraph);

      // What the renderer reports when this paragraph becomes the first visible
      // content: a collapsed range at its start.
      const range = document.createRange();
      range.setStart(node, 0);
      range.collapse(true);
      const relocation = host.relocationAt(section, range);

      expect(relocation.cfi).toBeDefined();
      expect(isCfi(relocation.cfi ?? "")).toBe(true);
      const resolved = host.resolveLocator(relocation.cfi ?? "");
      expect(resolved?.index).toBe(section);
      const anchored = resolved?.anchor?.(document) as Range;
      expect(anchored.startContainer).toBe(node);
      expect(anchored.startOffset).toBe(0);
      expect((anchored.startContainer as Text).data.startsWith(marker)).toBe(
        true,
      );

      await host.close();
    },
  );

  it("produces distinct, correctly ordered CFIs across sections", async () => {
    const host = await openEpub();
    const first = host.relocationAt(0);
    const second = host.relocationAt(1);

    expect(first.cfi).not.toBe(second.cfi);
    expect(compareCfi(first.cfi ?? "", second.cfi ?? "")).toBeLessThan(0);
    expect(second.fraction).toBeGreaterThan(first.fraction);
    await host.close();
  });

  it("carries the SPEC §5.1 relocation payload shape", async () => {
    const host = await openEpub();

    const relocation = host.relocationAt(1);

    expect(relocation.section).toEqual({ current: 1, total: 2 });
    expect(relocation.fraction).toBeGreaterThan(0);
    expect(relocation.fraction).toBeLessThanOrEqual(1);
    expect(relocation.totalEstimate).toBeGreaterThan(0);
    expect(relocation.page).toBeUndefined();
    await host.close();
  });

  it("reports page numbers instead of CFI-only positions for fixed-layout books", async () => {
    const host = new FoliateHost({ mime: CBZ_MIME });
    await host.open(await fixtureBytes(SYNTHETIC_PANELS_CBZ));

    const relocation = host.relocationAt(3);

    expect(relocation.page).toBe(4);
    expect(host.resolveLocator({ page: 4 })?.index).toBe(3);
    await host.close();
  });
});

describe("FoliateHost.resolveLocator (SPEC §5.1 Locator)", () => {
  it("resolves an href to its spine index", async () => {
    const host = await openEpub();

    expect(host.resolveLocator("OEBPS/ch2.xhtml")?.index).toBe(1);
    await host.close();
  });

  it("resolves a book fraction to a section", async () => {
    const host = await openEpub();

    expect(host.resolveLocator({ fraction: 0 })?.index).toBe(0);
    expect(host.resolveLocator({ fraction: 0.75 })?.index).toBe(1);
    await host.close();
  });

  it("returns null for targets it cannot resolve rather than throwing", async () => {
    const host = await openEpub();

    expect(host.resolveLocator("no-such-file.xhtml")).toBeNull();
    expect(host.resolveLocator({ page: 99 })).toBeNull();
    await host.close();
  });

  it("rejects goTo for an unresolvable target", async () => {
    const host = await openEpub();

    await expect(host.goTo("no-such-file.xhtml")).rejects.toThrowError(
      /cannot resolve/,
    );
    await host.close();
  });
});

describe("FoliateHost event subscription (SPEC §5.1)", () => {
  it("delivers relocate payloads and stops after unsubscribe", async () => {
    const host = await openEpub();
    const seen: string[] = [];
    const unsub = host.on("relocate", (relocation) =>
      seen.push(relocation.cfi ?? ""),
    );

    host.emit("relocate", host.relocationAt(0));
    unsub();
    host.emit("relocate", host.relocationAt(1));

    expect(seen).toEqual(["epubcfi(/6/2)"]);
    await host.close();
  });
});

/*
 * Gap: foliate-js's renderer needs a real layout engine, so `FoliateHost.attach()`
 * — and therefore renderer-emitted relocate events, `next`/`prev`, and both
 * flows — cannot be asserted under jsdom. That half now runs in Chromium:
 * `test/browser/render.browser.test.ts` (`pnpm test:browser`). Search and
 * annotation overlays remain unasserted anywhere until M1-7 implements them.
 */
