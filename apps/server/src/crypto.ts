/**
 * Small crypto helpers (SPEC §10.4): constant-time token comparison and the
 * digest primitives the auth surfaces need. All comparisons that decide
 * authorization go through {@link constantTimeEqualHex} so a token or key never
 * leaks via early-exit timing.
 */

import { createHash, timingSafeEqual } from "node:crypto";

/** Lowercase hex SHA-256 of a UTF-8 string. Device bearer tokens are stored hashed. */
export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

/** Lowercase hex MD5 of a UTF-8 string — kosync's `x-auth-key` is `md5(password)`. */
export function md5Hex(input: string): string {
  return createHash("md5").update(input, "utf8").digest("hex");
}

/**
 * Constant-time comparison of two hex strings. Returns false for a length
 * mismatch (which `timingSafeEqual` cannot handle) but does the compare over
 * fixed-size digest buffers, so the timing carries no information about which
 * byte differed.
 */
export function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (ba.length !== bb.length || ba.length === 0) return false;
  return timingSafeEqual(ba, bb);
}
