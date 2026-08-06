import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type CacheLike,
  type CacheStorageLike,
  WebCoverCache,
} from "./coverCache.js";

/**
 * In-memory fake of the slice of Cache Storage {@link WebCoverCache} uses. Keys
 * on the request URL string, stores the response body as bytes so `.blob()`
 * round-trips like the real thing.
 */
function makeFakeCacheStorage(): {
  storage: CacheStorageLike;
  openCount: () => number;
} {
  const store = new Map<string, ArrayBuffer>();
  let opens = 0;
  const cache: CacheLike = {
    async match(request) {
      const bytes = store.get(request);
      return bytes ? new Response(bytes) : undefined;
    },
    async put(request, response) {
      store.set(request, await response.arrayBuffer());
    },
    async delete(request) {
      return store.delete(request);
    },
  };
  return {
    storage: {
      async open() {
        opens += 1;
        return cache;
      },
    },
    openCount: () => opens,
  };
}

describe("WebCoverCache", () => {
  let fake: ReturnType<typeof makeFakeCacheStorage>;
  let cache: WebCoverCache;

  beforeEach(() => {
    fake = makeFakeCacheStorage();
    cache = new WebCoverCache(fake.storage, "test-covers");
  });

  it("returns undefined on a miss", async () => {
    expect(await cache.get("nope")).toBeUndefined();
    expect(await cache.has("nope")).toBe(false);
  });

  it("stores and retrieves a blob round-trip", async () => {
    await cache.put("book-1", new Blob(["cover-bytes"]));
    expect(await cache.has("book-1")).toBe(true);
    const got = await cache.get("book-1");
    expect(await got?.text()).toBe("cover-bytes");
  });

  it("deletes a key", async () => {
    await cache.put("book-1", new Blob(["x"]));
    await cache.delete("book-1");
    expect(await cache.has("book-1")).toBe(false);
  });

  it("fetchAndCache calls the fetcher once, then serves from cache", async () => {
    const fetcher = vi.fn(async () => new Blob(["remote"]));

    const first = await cache.fetchAndCache("k", fetcher);
    const second = await cache.fetchAndCache("k", fetcher);

    expect(await first.text()).toBe("remote");
    expect(await second.text()).toBe("remote");
    // Never re-hotlinked: the fetcher ran exactly once across both calls.
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("opens the underlying cache lazily and only once", async () => {
    expect(fake.openCount()).toBe(0);
    await cache.get("a");
    await cache.get("b");
    expect(fake.openCount()).toBe(1);
  });

  it("throws when no Cache Storage is available", () => {
    expect(
      () => new WebCoverCache(undefined as unknown as CacheStorageLike),
    ).toThrow(/Cache Storage/);
  });
});
