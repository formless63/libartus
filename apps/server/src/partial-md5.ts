/**
 * KOReader partial-MD5 digest (SPEC §7.3, kosync interop).
 *
 * KOReader identifies a document in the kosync protocol by a *partial* MD5:
 * instead of hashing the whole file, it hashes twelve 1 KiB samples taken at
 * exponentially growing offsets. This lets a phone digest a multi-GB book in a
 * few reads while still being collision-safe enough for a personal library.
 *
 * Reference implementation — `util.partialMD5` in KOReader
 * (frontend/util.lua), verified 2026-08 against `koreader/koreader@master`:
 *
 *   function util.partialMD5(filepath)
 *       local file = io.open(filepath, "rb")
 *       local step, size = 1024, 1024
 *       local update = md5()
 *       for i = -1, 10 do
 *           file:seek("set", lshift(step, 2*i))
 *           local sample = file:read(size)
 *           if sample then update(sample) else break end
 *       end
 *       return update()
 *   end
 *
 * The one subtlety is `lshift(step, 2*i)` for `i = -1`. KOReader runs on
 * LuaJIT, whose `bit.lshift` takes the shift count modulo 32 over a 32-bit
 * result. So `lshift(1024, -2)` = `1024 << (-2 mod 32)` = `1024 << 30` =
 * 2^40 truncated to 32 bits = **0**. Every real reimplementation (the Python
 * KOReader sync tools, the Go clients) reproduces this quirk, so the first
 * sample is always taken at offset 0.
 *
 * The resulting sample offsets, in bytes, are therefore:
 *
 *   i:      -1     0     1      2      3       4        5    …        10
 *   offset:  0  1024  4096  16384  65536  262144  1048576  …  1073741824
 *          (=2^0? no — 0)  2^10   2^12   2^14   2^16    2^18    2^20  … 2^30
 *
 * i.e. offset(i) = 2^(10 + 2i) for i ≥ 0, and 0 for i = -1. Reads that fall at
 * or past EOF return no bytes; KOReader `break`s on the first such miss, and
 * since offsets strictly increase we do the same. A final short read (offset
 * inside the file but fewer than 1024 bytes remaining) still contributes its
 * bytes, exactly as Lua's `file:read(size)` returns the partial tail.
 */

import { createHash } from "node:crypto";

const STEP = 1024;
const SIZE = 1024;

/**
 * The byte offsets sampled, in order — exported so tests can assert the exact
 * KOReader schedule rather than trusting the loop below.
 */
export const PARTIAL_MD5_OFFSETS: readonly number[] = Array.from(
  { length: 12 },
  (_, idx) => {
    const i = idx - 1; // i runs -1 .. 10
    // LuaJIT bit.lshift(STEP, 2*i): shift amount taken mod 32, 32-bit result.
    const shift = (((2 * i) % 32) + 32) % 32; // i=-1 -> 30
    return (STEP * 2 ** shift) >>> 0; // 32-bit wrap: shift 30 -> offset 0
  },
);

/**
 * Compute KOReader's partial-MD5 digest of a file's bytes.
 *
 * @param bytes the complete file contents (the caller reads the file; this is
 *   pure so it stays trivially testable and dependency-free).
 * @returns lowercase hex MD5 of the concatenated 1 KiB samples.
 */
export function koreaderPartialMd5(bytes: Uint8Array): string {
  const md5 = createHash("md5");
  for (const offset of PARTIAL_MD5_OFFSETS) {
    if (offset >= bytes.length) break; // seek past EOF -> read returns nil -> break
    const sample = bytes.subarray(offset, offset + SIZE);
    if (sample.length === 0) break;
    md5.update(sample);
  }
  return md5.digest("hex");
}
