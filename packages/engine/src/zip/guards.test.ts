/**
 * Guard unit tests (SPEC §10.1). M1-2 extends these with crafted hostile
 * archives; these cover the path/limit predicates the reader depends on.
 */

import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { openArchive, scanArchive } from "./archive.js";
import { ArchiveBudget, ArchiveError, isSafeEntryPath } from "./guards.js";

const encoder = new TextEncoder();
const zip = (entries: Record<string, string>): Uint8Array =>
  zipSync(
    Object.fromEntries(
      Object.entries(entries).map(([k, v]) => [k, encoder.encode(v)]),
    ),
    {
      level: 0,
    },
  );

describe("isSafeEntryPath", () => {
  it.each([
    "mimetype",
    "OEBPS/ch1.xhtml",
    "a/b/c/d.png",
    "weird..name.xhtml",
    "..leading-dots.xhtml",
    "dir/",
  ])("accepts %j", (name) => {
    expect(isSafeEntryPath(name)).toBe(true);
  });

  it.each([
    "",
    "../escape.txt",
    "OEBPS/../../escape.txt",
    "a/../../b",
    "..\\escape.txt",
    "/etc/passwd",
    "\\\\server\\share\\x",
    "C:/Windows/system32",
    "c:\\Windows\\system32",
    "ok\0.txt",
  ])("rejects %j", (name) => {
    expect(isSafeEntryPath(name)).toBe(false);
  });
});

describe("ArchiveBudget", () => {
  it("throws entry-cap past the entry limit", () => {
    const budget = new ArchiveBudget({ maxEntries: 2 });
    budget.countEntry();
    budget.countEntry();

    expect(() => budget.countEntry()).toThrowError(
      expect.objectContaining({ code: "entry-cap" }),
    );
  });

  it("throws size-cap past the decompressed-byte limit", () => {
    const budget = new ArchiveBudget({ maxTotalBytes: 10 });
    budget.addBytes(6);

    expect(() => budget.addBytes(5)).toThrowError(
      expect.objectContaining({ code: "size-cap" }),
    );
  });

  it("rejects nonsensical sizes as malformed", () => {
    const budget = new ArchiveBudget();

    expect(() => budget.addBytes(-1)).toThrowError(
      expect.objectContaining({ code: "malformed" }),
    );
    expect(() => budget.addBytes(Number.NaN)).toThrowError(
      expect.objectContaining({ code: "malformed" }),
    );
  });

  it("defaults to the SPEC §10.1 limits", () => {
    expect(new ArchiveBudget().limits).toEqual({
      maxEntries: 10_000,
      maxTotalBytes: 1_610_612_736,
    });
  });
});

describe("openArchive / scanArchive", () => {
  it("round-trips a well-formed archive", () => {
    const archive = openArchive(zip({ "a.txt": "alpha", "dir/b.txt": "beta" }));

    expect(archive.names).toEqual(["a.txt", "dir/b.txt"]);
    expect(archive.readText("dir/b.txt")).toBe("beta");
    expect(archive.read("missing.txt")).toBeUndefined();
    expect(archive.totalBytes).toBe(9);
  });

  it("refuses a zip-slip entry before inflating it", () => {
    const bytes = zip({ "ok.txt": "fine", "../../etc/passwd": "pwned" });

    expect(() => openArchive(bytes)).toThrowError(
      expect.objectContaining({ code: "zip-slip" }),
    );
    expect(() => scanArchive(bytes)).toThrowError(
      expect.objectContaining({ code: "zip-slip" }),
    );
  });

  it("refuses an absolute entry path", () => {
    expect(() => openArchive(zip({ "/etc/shadow": "x" }))).toThrowError(
      expect.objectContaining({ code: "zip-slip" }),
    );
  });

  it("enforces the entry cap", () => {
    const bytes = zip({ "a.txt": "a", "b.txt": "b", "c.txt": "c" });

    expect(() => openArchive(bytes, { maxEntries: 2 })).toThrowError(
      expect.objectContaining({ code: "entry-cap" }),
    );
  });

  it("enforces the decompressed-size cap", () => {
    const bytes = zip({ "big.txt": "x".repeat(4096) });

    expect(() => openArchive(bytes, { maxTotalBytes: 1024 })).toThrowError(
      expect.objectContaining({ code: "size-cap" }),
    );
  });

  it("reports garbage input as malformed rather than crashing", () => {
    expect(() =>
      openArchive(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])),
    ).toThrowError(ArchiveError);
  });

  it("scans metadata without inflating entry bodies", () => {
    const entries = scanArchive(zip({ "a.txt": "alpha", "b.txt": "bb" }));

    expect(entries).toEqual([
      { name: "a.txt", size: 5 },
      { name: "b.txt", size: 2 },
    ]);
  });
});
