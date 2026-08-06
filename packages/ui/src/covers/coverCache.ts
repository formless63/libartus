/**
 * Cover image cache (SPEC §8: "Covers through a small image-cache layer … never
 * re-hotlink covers repeatedly").
 *
 * The interface is deliberately storage-agnostic so the web (Cache Storage API)
 * and a later device/filesystem implementation satisfy the same contract; the
 * library grid only ever talks to {@link CoverCache}, never to `caches` or the
 * filesystem directly. Keys are opaque strings the caller chooses (a book id, a
 * cover URL, a content hash) — the cache never inspects them.
 */

/**
 * A content-addressable store of cover image blobs. All methods are async so a
 * filesystem/IndexedDB implementation fits the same shape as the synchronous-ish
 * Cache Storage one.
 */
export interface CoverCache {
  /** The cached blob for `key`, or `undefined` on a miss. */
  get(key: string): Promise<Blob | undefined>;
  /** Store (or replace) the blob for `key`. */
  put(key: string, blob: Blob): Promise<void>;
  /** Whether `key` is present without materialising the blob. */
  has(key: string): Promise<boolean>;
  /** Drop `key` if present. */
  delete(key: string): Promise<void>;
  /**
   * Return the cached blob for `key`, fetching it via `fetcher` on a miss and
   * storing the result before returning. This is the "never re-hotlink" path:
   * the remote URL is hit at most once per key, ever.
   */
  fetchAndCache(key: string, fetcher: () => Promise<Blob>): Promise<Blob>;
}

/**
 * Minimal slice of the DOM `CacheStorage` / `Cache` we depend on — declared so
 * the class can be constructed with a fake in tests (Cache Storage is absent
 * from Node/jsdom/happy-dom) and so the surface we rely on is explicit.
 */
export interface CacheLike {
  match(request: string): Promise<Response | undefined>;
  put(request: string, response: Response): Promise<void>;
  delete(request: string): Promise<boolean>;
}
export interface CacheStorageLike {
  open(cacheName: string): Promise<CacheLike>;
}

/** Default Cache Storage bucket name for covers. */
export const COVER_CACHE_NAME = "libartus-covers";

/**
 * Turn an opaque cache key into a same-origin request URL. Cache Storage keys on
 * `Request`/URL, so we namespace keys under an app-internal path that is never
 * actually fetched — only used as a stable map key.
 */
function keyToRequest(key: string): string {
  return `https://covers.libartus.invalid/${encodeURIComponent(key)}`;
}

/**
 * {@link CoverCache} backed by the browser Cache Storage API (web shell).
 *
 * Cache Storage persists across sessions and is evictable by the UA under
 * storage pressure — exactly right for covers, which are always re-derivable
 * from the source. The `CacheStorageLike` is injectable so this class is unit
 * testable without a live browser.
 */
export class WebCoverCache implements CoverCache {
  readonly #storage: CacheStorageLike;
  readonly #cacheName: string;
  #cache: CacheLike | undefined;

  constructor(
    storage: CacheStorageLike = globalThis.caches as unknown as CacheStorageLike,
    cacheName: string = COVER_CACHE_NAME,
  ) {
    if (!storage) {
      throw new Error(
        "WebCoverCache: Cache Storage API unavailable (no `caches` global)",
      );
    }
    this.#storage = storage;
    this.#cacheName = cacheName;
  }

  async #open(): Promise<CacheLike> {
    this.#cache ??= await this.#storage.open(this.#cacheName);
    return this.#cache;
  }

  async get(key: string): Promise<Blob | undefined> {
    const cache = await this.#open();
    const hit = await cache.match(keyToRequest(key));
    return hit ? await hit.blob() : undefined;
  }

  async has(key: string): Promise<boolean> {
    const cache = await this.#open();
    return (await cache.match(keyToRequest(key))) !== undefined;
  }

  async put(key: string, blob: Blob): Promise<void> {
    const cache = await this.#open();
    await cache.put(keyToRequest(key), new Response(blob));
  }

  async delete(key: string): Promise<void> {
    const cache = await this.#open();
    await cache.delete(keyToRequest(key));
  }

  async fetchAndCache(
    key: string,
    fetcher: () => Promise<Blob>,
  ): Promise<Blob> {
    const existing = await this.get(key);
    if (existing) return existing;
    const blob = await fetcher();
    await this.put(key, blob);
    return blob;
  }
}
