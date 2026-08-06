/**
 * SPEC §5.3 step 8: `panel_cache` keying.
 *
 * The engine computes the key but does not own the table — persistence lives in
 * `packages/data`, which the engine must not import. The key is over the
 * *encoded* image bytes (what the CBZ entry holds), not the decoded pixels, so
 * it can be computed before the expensive decode.
 */

import { ALGO_VERSION } from "./panelize.js";

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/**
 * `sha256(imageBytes) + ':' + ALGO_VERSION`.
 *
 * Uses WebCrypto, which exists in browsers, workers and Node ≥18 alike, so the
 * same key is produced wherever panelisation runs.
 */
export async function panelCacheKey(imageBytes: Uint8Array): Promise<string> {
  const view = imageBytes.buffer.slice(
    imageBytes.byteOffset,
    imageBytes.byteOffset + imageBytes.byteLength,
  ) as ArrayBuffer;
  const digest = await crypto.subtle.digest("SHA-256", view);
  return `${toHex(digest)}:${ALGO_VERSION}`;
}
