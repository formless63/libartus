/**
 * M0-4 — fixtures verified loadable (SPEC §13 "unzip smoke test").
 *
 * Reads `fixtures/minimal.epub` and `fixtures/synthetic-panels.cbz` through the
 * guarded reader (SPEC §10.1) and pins their entry lists, so a fixture that is
 * silently replaced or corrupted fails here rather than deep inside a host.
 * `fixtures/` is read-only: these tests only read.
 */

import { describe, expect, it } from "vitest";
import { ArchiveError, openArchive } from "../src/zip/index.js";
import {
  fixtureBytes,
  MINIMAL_EPUB,
  SYNTHETIC_PANELS_CBZ,
} from "./fixtures.js";

describe("fixtures/minimal.epub", () => {
  it("unzips to the expected OCF entry list", async () => {
    const archive = openArchive(await fixtureBytes(MINIMAL_EPUB));

    expect(archive.names).toEqual([
      "mimetype",
      "META-INF/container.xml",
      "OEBPS/package.opf",
      "OEBPS/nav.xhtml",
      "OEBPS/ch1.xhtml",
      "OEBPS/ch2.xhtml",
    ]);
  });

  it("carries a stored, first-position mimetype declaring an EPUB", async () => {
    const archive = openArchive(await fixtureBytes(MINIMAL_EPUB));

    expect(archive.names[0]).toBe("mimetype");
    expect(archive.readText("mimetype")).toBe("application/epub+zip");
  });

  it("declares OEBPS/package.opf as the OCF rootfile", async () => {
    const archive = openArchive(await fixtureBytes(MINIMAL_EPUB));

    const container = archive.readText("META-INF/container.xml") ?? "";
    expect(container).toContain('full-path="OEBPS/package.opf"');
  });

  it("has both content documents in the spine with [n.i] position markers", async () => {
    const archive = openArchive(await fixtureBytes(MINIMAL_EPUB));

    const opf = archive.readText("OEBPS/package.opf") ?? "";
    expect(opf).toContain('<itemref idref="c1"/>');
    expect(opf).toContain('<itemref idref="c2"/>');

    for (const [href, marker] of [
      ["OEBPS/ch1.xhtml", "[1.1]"],
      ["OEBPS/ch2.xhtml", "[2.1]"],
    ] as const) {
      const doc = archive.readText(href) ?? "";
      expect(doc, href).toContain(marker);
      expect(doc.match(/\[\d+\.\d+\]/g) ?? [], href).toHaveLength(40);
    }
  });
});

describe("fixtures/synthetic-panels.cbz", () => {
  it("unzips to exactly six page images in reading order", async () => {
    const archive = openArchive(await fixtureBytes(SYNTHETIC_PANELS_CBZ));

    expect(archive.names).toEqual([
      "p1.png",
      "p2.png",
      "p3.png",
      "p4.png",
      "p5.png",
      "p6.png",
    ]);
    expect(archive.entries).toHaveLength(6);
  });

  it("stores every page as a real PNG with non-trivial size", async () => {
    const archive = openArchive(await fixtureBytes(SYNTHETIC_PANELS_CBZ));
    const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

    for (const entry of archive.entries) {
      const bytes = archive.read(entry.name);
      expect(bytes, entry.name).toBeDefined();
      expect([...(bytes ?? []).slice(0, 8)], entry.name).toEqual(pngSignature);
      expect(entry.size, entry.name).toBeGreaterThan(1024);
    }
  });
});

describe("archive guards on the fixtures (SPEC §10.1)", () => {
  it("rejects the fixtures when the entry cap is set below their entry count", async () => {
    const bytes = await fixtureBytes(SYNTHETIC_PANELS_CBZ);

    expect(() => openArchive(bytes, { maxEntries: 5 })).toThrowError(
      expect.objectContaining({ code: "entry-cap" }),
    );
  });

  it("rejects the fixtures when the size cap is set below their inflated size", async () => {
    const bytes = await fixtureBytes(MINIMAL_EPUB);

    expect(() => openArchive(bytes, { maxTotalBytes: 100 })).toThrowError(
      ArchiveError,
    );
  });

  it("accepts both fixtures under the normative SPEC §10.1 defaults", async () => {
    for (const name of [MINIMAL_EPUB, SYNTHETIC_PANELS_CBZ]) {
      const archive = openArchive(await fixtureBytes(name));
      expect(archive.totalBytes, name).toBeGreaterThan(0);
      expect(archive.totalBytes, name).toBeLessThan(1_610_612_736);
    }
  });
});
