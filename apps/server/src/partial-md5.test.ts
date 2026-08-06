import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { koreaderPartialMd5, PARTIAL_MD5_OFFSETS } from "./partial-md5.js";

describe("koreader partial-md5", () => {
  it("samples the exact KOReader offset schedule", () => {
    // offset(i) = 2^(10+2i) for i>=0, and 0 for i=-1 (LuaJIT lshift wraparound).
    expect(PARTIAL_MD5_OFFSETS).toEqual([
      0, // i=-1
      1024, // 2^10
      4096, // 2^12
      16384, // 2^14
      65536, // 2^16
      262144, // 2^18
      1048576, // 2^20
      4194304, // 2^22
      16777216, // 2^24
      67108864, // 2^26
      268435456, // 2^28
      1073741824, // 2^30
    ]);
  });

  it("matches a hand-rolled reference over a multi-sample file", () => {
    // 5000 bytes covers offsets 0, 1024, 4096 (three samples), then EOF.
    const bytes = new Uint8Array(5000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 0xff;

    const ref = createHash("md5");
    for (const off of [0, 1024, 4096]) {
      ref.update(bytes.subarray(off, off + 1024));
    }
    expect(koreaderPartialMd5(bytes)).toBe(ref.digest("hex"));
  });

  it("hashes only the first sample for a file under 1024 bytes", () => {
    const bytes = new Uint8Array(500).fill(0xab);
    const ref = createHash("md5").update(bytes).digest("hex");
    expect(koreaderPartialMd5(bytes)).toBe(ref);
  });

  it("is stable and distinguishes different content", () => {
    const a = new Uint8Array(3000).fill(1);
    const b = new Uint8Array(3000).fill(2);
    expect(koreaderPartialMd5(a)).toBe(koreaderPartialMd5(a));
    expect(koreaderPartialMd5(a)).not.toBe(koreaderPartialMd5(b));
  });
});
