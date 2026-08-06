/**
 * Downloaded-bytes storage (M2-10/M2-11, SPEC §7.1 `files`, §8 storage screen).
 *
 * `FileStore` is the storage-agnostic contract the download/library/storage
 * flows talk to — never `navigator.storage` directly — so the orchestration is
 * unit-testable with an in-memory fake (real OPFS cannot run in vitest; the OPFS
 * implementation lives in `opfsFileStore.ts`). Keys are opaque paths the caller
 * chooses (e.g. `books/<id>.epub`); the store treats them as flat identifiers.
 */

/** A blob store for downloaded book files. */
export interface FileStore {
  /** Store (or replace) the bytes for `key`. */
  write(key: string, data: Blob): Promise<void>;
  /** The stored bytes for `key`, or `undefined` on a miss. */
  read(key: string): Promise<Blob | undefined>;
  /** Byte length stored for `key`, or `undefined` on a miss. */
  size(key: string): Promise<number | undefined>;
  /** Drop `key` if present (no-op on a miss). */
  delete(key: string): Promise<void>;
}

/** An in-memory {@link FileStore} — the test seam, and a safe non-OPFS fallback. */
export class MemoryFileStore implements FileStore {
  readonly #map = new Map<string, Blob>();

  async write(key: string, data: Blob): Promise<void> {
    this.#map.set(key, data);
  }
  async read(key: string): Promise<Blob | undefined> {
    return this.#map.get(key);
  }
  async size(key: string): Promise<number | undefined> {
    return this.#map.get(key)?.size;
  }
  async delete(key: string): Promise<void> {
    this.#map.delete(key);
  }
}

/**
 * SHA-256 of a blob as lowercase hex — the `files.sha256` digest and the SPEC
 * §7.3 positions/sync `bookKey`. Uses Web Crypto (`crypto.subtle`), present in
 * browsers and Node ≥ 20.
 */
export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    await blob.arrayBuffer(),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
