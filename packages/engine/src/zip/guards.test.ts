/**
 * Guard unit tests (SPEC §10.1). M1-2 extends these with crafted hostile
 * archives; these cover the path/limit predicates the reader depends on.
 */

import { unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  compressibleBytes,
  dataDescriptorZip,
  renameEntry,
  underReportingZip,
} from "../../test/hostile-zip.js";
import { openArchive, repackArchive, scanArchive } from "./archive.js";
import {
  ArchiveBudget,
  ArchiveError,
  assertSafeEntryPath,
  isSafeEntryPath,
  RATIO_FLOOR_BYTES,
} from "./guards.js";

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
    // Only whole segments are refused; a prefix or an extension is a filename.
    "OEBPS/__proto__.xhtml",
    "js/prototype.js",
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
    // Not traversal — names that hijack any object they are used as a key on.
    "__proto__",
    "OEBPS/__proto__",
    "__proto__/cover.png",
    "constructor",
    "OEBPS/prototype",
  ])("rejects %j", (name) => {
    expect(isSafeEntryPath(name)).toBe(false);
  });

  it("distinguishes a polluting name from a traversal attempt", () => {
    expect(() => assertSafeEntryPath("OEBPS/__proto__")).toThrowError(
      expect.objectContaining({ code: "unsafe-name" }),
    );
    expect(() => assertSafeEntryPath("../escape.txt")).toThrowError(
      expect.objectContaining({ code: "zip-slip" }),
    );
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

  it("does not fire the ratio bound below the floor", () => {
    const budget = new ArchiveBudget({ maxCompressionRatio: 2 });

    // Small enough not to be a bomb whatever its ratio — including one whose
    // stored size is unknown.
    budget.checkRatio("tiny.css", 1, RATIO_FLOOR_BYTES);
    budget.checkRatio("unknown.css", undefined, RATIO_FLOOR_BYTES);
    // And a plausible ratio passes at any size.
    budget.checkRatio("prose.xhtml", RATIO_FLOOR_BYTES, RATIO_FLOOR_BYTES * 2);

    expect(() =>
      budget.checkRatio("bomb.txt", 1024, RATIO_FLOOR_BYTES + 1),
    ).toThrowError(expect.objectContaining({ code: "ratio-cap" }));
  });

  it.each([undefined, 0, -1, Number.NaN])(
    "refuses a big entry whose stored size reads %j",
    (compressed) => {
      // The bound cannot be switched off by declining to declare a size: which
      // entries have one is the archive's choice, so "unknown" fails closed.
      expect(() =>
        new ArchiveBudget().checkRatio(
          "dd.bin",
          compressed,
          RATIO_FLOOR_BYTES * 2,
        ),
      ).toThrowError(expect.objectContaining({ code: "ratio-cap" }));
    },
  );

  it("defaults to the SPEC §10.1 limits", () => {
    expect(new ArchiveBudget().limits).toEqual({
      maxEntries: 10_000,
      maxTotalBytes: 1_610_612_736,
      maxCompressionRatio: 200,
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

  it("refuses a prototype-polluting entry name at the door", () => {
    const bytes = renameEntry(
      zipSync(
        { "ok.txt": encoder.encode("fine"), pl4ceh0ld: new Uint8Array(1000) },
        { level: 0 },
      ),
      // Same byte length as the name it stands in for.
      "pl4ceh0ld",
      "__proto__",
    );

    expect(() => openArchive(bytes)).toThrowError(
      expect.objectContaining({ code: "unsafe-name" }),
    );
    expect(() => scanArchive(bytes)).toThrowError(
      expect.objectContaining({ code: "unsafe-name" }),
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

/**
 * The bug the M1-8 audit found: the declared sizes are the attacker's, and
 * `scanArchive` (like `unzipSync`, and like foliate-js's vendored zip.js)
 * believes them. Everything here is asserted against *counted* bytes.
 */
describe("openArchive — an archive that under-reports its sizes", () => {
  const MEGABYTE = 1_048_576;
  const bomb = (bytes = 8 * MEGABYTE): Uint8Array<ArrayBuffer> =>
    underReportingZip(
      {
        "ok.txt": new TextEncoder().encode("fine"),
        "bomb.bin": compressibleBytes(bytes),
      },
      { "bomb.bin": 16 },
    );

  it("is invisible to the central-directory scan, which is why it worked", () => {
    const entries = scanArchive(bomb(), { maxTotalBytes: 4096 });

    expect(entries).toEqual([
      { name: "ok.txt", size: 4 },
      { name: "bomb.bin", size: 16 },
    ]);
  });

  it("trips the size cap on real inflated bytes", () => {
    expect(() =>
      openArchive(bomb(), {
        maxTotalBytes: MEGABYTE,
        maxCompressionRatio: 1e9,
      }),
    ).toThrowError(expect.objectContaining({ code: "size-cap" }));
  });

  it("trips the ratio bound before the byte cap has to absorb it", () => {
    expect(() => openArchive(bomb())).toThrowError(
      expect.objectContaining({ code: "ratio-cap" }),
    );
  });

  it("reports the true size when it is within budget", () => {
    const archive = openArchive(
      underReportingZip(
        { "under.txt": new TextEncoder().encode("x".repeat(50_000)) },
        { "under.txt": 3 },
      ),
      { maxCompressionRatio: 1e9 },
    );

    expect(archive.entries).toEqual([{ name: "under.txt", size: 50_000 }]);
    expect(archive.totalBytes).toBe(50_000);
    expect(archive.read("under.txt")?.length).toBe(50_000);
  });
});

describe("repackArchive", () => {
  it("re-encodes every entry stored, with honest sizes", () => {
    const archive = openArchive(
      underReportingZip(
        { "a.txt": new TextEncoder().encode("alpha".repeat(2000)) },
        { "a.txt": 1 },
      ),
      { maxCompressionRatio: 1e9 },
    );

    const repacked = repackArchive(archive);
    const declared = scanArchive(repacked);

    // What a reader with no caps of its own (zip.js) would be told, and what it
    // would actually get, are now the same number.
    expect(declared).toEqual([{ name: "a.txt", size: 10_000 }]);
    expect(unzipSync(repacked)["a.txt"]?.length).toBe(10_000);
    expect(openArchive(repacked).readText("a.txt")).toBe("alpha".repeat(2000));
  });

  it("round-trips a well-formed archive unchanged", () => {
    const original = openArchive(
      zip({ "a.txt": "alpha", "dir/b.txt": "beta" }),
    );
    const back = openArchive(repackArchive(original));

    expect(back.names).toEqual(original.names);
    expect(back.readText("dir/b.txt")).toBe("beta");
    expect(back.totalBytes).toBe(original.totalBytes);
  });

  /**
   * The regression the M1-8 re-audit found in the repack itself: a zip is built
   * from an object keyed by entry name, and one name is not a name.
   */
  it("refuses an entry that would pollute the record's prototype", () => {
    const payload = new Uint8Array(1000);
    const files = new Map<string, Uint8Array>([
      ["ok.txt", encoder.encode("fine")],
      ["__proto__", payload],
    ]);
    const archive = {
      entries: [...files].map(([name, data]) => ({
        name,
        size: data.length,
      })),
      names: [...files.keys()],
      totalBytes: 1004,
      read: (name: string) => files.get(name),
      readText: () => undefined,
    };

    expect(() => repackArchive(archive)).toThrowError(
      expect.objectContaining({ code: "unsafe-name" }),
    );

    // What that refusal is worth: the same names through a plain object make
    // `zipSync` walk the payload's byte indices as if they were entries.
    const hijacked: Record<string, Uint8Array> = {};
    for (const [name, data] of files) hijacked[name] = data;
    let amplified = 0;
    unzipSync(zipSync(hijacked, { level: 0 }), {
      filter: () => {
        amplified += 1;
        return false;
      },
    });
    expect(amplified).toBe(1001);
  });
});

/**
 * An entry written with a data descriptor declares its sizes *after* its data,
 * so a streaming reader has no stored size at the moment it needs one — and the
 * ratio guard used to take that as "nothing to judge", which let an archive
 * disable the guard by choosing how it was written.
 */
describe("openArchive — entries written with a data descriptor", () => {
  it("reads an honest one, recovering the size from the central directory", () => {
    const bytes = dataDescriptorZip(
      "a.txt",
      encoder.encode("alpha".repeat(50)),
    );
    const archive = openArchive(bytes);

    expect(archive.names).toEqual(["a.txt"]);
    expect(archive.readText("a.txt")).toBe("alpha".repeat(50));
  });

  it("still trips the ratio bound on a bomb", () => {
    const bytes = dataDescriptorZip(
      "bomb.bin",
      compressibleBytes(8 * 1_048_576),
    );

    expect(() => openArchive(bytes)).toThrowError(
      expect.objectContaining({ code: "ratio-cap" }),
    );
  });
});
