/**
 * Admin CLI: mint a per-device bearer token (SPEC §7.3).
 *
 *   pnpm --filter @libartus/server mint-token <device-label>
 *
 * Inserts a token for the device into the server DB and prints the plaintext
 * ONCE (only its SHA-256 is stored). Point it at the same DB the server uses:
 *   LIBARTUS_DB=/data/libartus.db pnpm --filter @libartus/server mint-token phone
 */

import { openServerDb } from "./db.js";

async function main(): Promise<void> {
  const device = process.argv[2];
  if (!device) {
    // eslint-disable-next-line no-console
    console.error(
      "usage: mint-token <device-label>   (env LIBARTUS_DB selects the DB)",
    );
    process.exit(2);
    return;
  }
  const dbPath = process.env.LIBARTUS_DB ?? "./data/libartus.db";
  const { raw, store } = await openServerDb(dbPath);
  const token = store.mintToken(device);
  raw.close();

  // eslint-disable-next-line no-console
  console.log(`device: ${device}`);
  // eslint-disable-next-line no-console
  console.log(`token:  ${token}`);
  // eslint-disable-next-line no-console
  console.log(
    "Store this now — it is not recoverable (only its hash is kept).",
  );
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("mint-token failed:", err);
  process.exit(1);
});
