/**
 * Streamed-comic page provider — SPEC §6.4 (OPDS-PSE / Komga).
 *
 * A fake in-memory provider serves the `synthetic-panels.cbz` pages as
 * individual images, standing in for a PSE/Komga client. The tests pin the
 * contract the connectors package will satisfy structurally: pages are fetched
 * lazily (page N only when loaded), the next page is prefetched, oversized and
 * non-image bytes are refused, and a fetched page still decodes into the
 * panelizer.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PageError } from "../src/errors.js";
import { FoliateHost } from "../src/foliate/foliate-host.js";
import {
  type ComicLoader,
  providerComicLoader,
} from "../src/foliate/page-provider.js";
import { panelize } from "../src/panelizer/index.js";
import type { PageProvider } from "../src/types.js";
import { openArchive } from "../src/zip/index.js";
import { type DomHandle, installDom } from "./dom.js";
import { CBZ_MIME, fixtureBytes, SYNTHETIC_PANELS_CBZ } from "./fixtures.js";
import { decodePng } from "./png.js";

/** The six fixture pages, in page order, as their raw PNG bytes. */
const archive = openArchive(await fixtureBytes(SYNTHETIC_PANELS_CBZ));
const pageBytes: Uint8Array[] = [...archive.names].sort().map((name) => {
  const bytes = archive.read(name);
  if (!bytes) throw new Error(`missing page ${name}`);
  return bytes;
});

/** Byte source of fixture page `index`, or a thrown error if absent. */
function fixturePage(index: number): Uint8Array {
  const bytes = pageBytes[index];
  if (!bytes) throw new Error(`no fixture page ${index}`);
  return bytes;
}

/** The `index`-th section's synthetic filename. */
function entryName(loader: ComicLoader, index: number): string {
  const entry = loader.entries[index];
  if (!entry) throw new Error(`no loader entry ${index}`);
  return entry.filename;
}

/** A provider that records every fetched index and can override per-page bytes. */
function fakeProvider(
  overrides: Readonly<Record<number, Uint8Array>> = {},
): PageProvider & { readonly fetched: readonly number[] } {
  const fetched: number[] = [];
  return {
    count: pageBytes.length,
    fetched,
    async fetchPage(index: number): Promise<Uint8Array> {
      fetched.push(index);
      return overrides[index] ?? fixturePage(index);
    },
  };
}

describe("providerComicLoader — lazy fetch and prefetch", () => {
  it("fetches nothing while only building the loader", () => {
    const provider = fakeProvider();
    const loader = providerComicLoader(provider);
    expect(provider.fetched).toEqual([]);
    expect(loader.entries).toHaveLength(pageBytes.length);
  });

  it("names entries so lexicographic order is page order", () => {
    const loader = providerComicLoader(fakeProvider());
    const names = loader.entries.map((entry) => entry.filename);
    expect([...names].sort()).toEqual(names);
  });

  it("fetches page N only when it is loaded, then prefetches N+1", async () => {
    const provider = fakeProvider();
    const loader = providerComicLoader(provider);

    // Load page 2: page 2 is fetched, page 3 is prefetched, nothing else.
    await loader.loadBlob(entryName(loader, 2));
    expect(provider.fetched).toEqual([2, 3]);

    // Loading page 3 is served from the prefetch cache — no second fetch of it.
    await loader.loadBlob(entryName(loader, 3));
    expect(provider.fetched).toEqual([2, 3, 4]);
  });

  it("does not prefetch past the last page", async () => {
    const provider = fakeProvider();
    const loader = providerComicLoader(provider);
    const last = provider.count - 1;
    await loader.loadBlob(entryName(loader, last));
    expect(provider.fetched).toEqual([last]);
  });

  it("stops prefetching once disposed (M2-15b teardown)", async () => {
    const provider = fakeProvider();
    const loader = providerComicLoader(provider);

    // FoliateHost.close() disposes the loader; a page load resolving after that
    // must not kick off its N+1 read-ahead — that fetch is a continuation
    // surviving teardown.
    loader.dispose();
    await loader.loadBlob(entryName(loader, 2));
    expect(provider.fetched).toEqual([2]);

    // Idempotent, and it only latches prefetch off — an explicit load still
    // serves the page it was asked for.
    loader.dispose();
    expect(await loader.loadBlob(entryName(loader, 4))).not.toBeNull();
    expect(provider.fetched).toEqual([2, 4]);
  });

  it("returns null for an unknown entry name without fetching", async () => {
    const provider = fakeProvider();
    const loader = providerComicLoader(provider);
    expect(await loader.loadBlob("not-a-page.png")).toBeNull();
    expect(provider.fetched).toEqual([]);
  });
});

describe("providerComicLoader — a fetched page feeds the panelizer", () => {
  it("decodes a loaded page and detects panels", async () => {
    const loader = providerComicLoader(fakeProvider());
    // p2 is a multi-panel page in the fixture ground truth.
    const blob = await loader.loadBlob(entryName(loader, 1));
    expect(blob).not.toBeNull();
    if (!blob) throw new Error("page 1 did not load");
    const bytes = new Uint8Array(await blob.arrayBuffer());

    const image = decodePng(bytes);
    const result = panelize(image, { mode: "ltr" });
    expect(result.panels.length).toBeGreaterThan(0);
  });
});

describe("providerComicLoader — §10.1 per-page guards", () => {
  it("refuses a page over the byte cap", async () => {
    const provider = fakeProvider();
    const loader = providerComicLoader(provider, { maxPageBytes: 16 });
    await expect(loader.loadBlob(entryName(loader, 0))).rejects.toMatchObject({
      code: "too-large",
    });
    await expect(loader.loadBlob(entryName(loader, 0))).rejects.toBeInstanceOf(
      PageError,
    );
  });

  it("refuses bytes that are not a recognised image", async () => {
    const provider = fakeProvider({ 0: new Uint8Array([1, 2, 3, 4, 5, 6]) });
    const loader = providerComicLoader(provider);
    await expect(loader.loadBlob(entryName(loader, 0))).rejects.toMatchObject({
      code: "not-an-image",
    });
  });

  it("refuses an empty page", async () => {
    const provider = fakeProvider({ 0: new Uint8Array(0) });
    const loader = providerComicLoader(provider);
    await expect(loader.loadBlob(entryName(loader, 0))).rejects.toMatchObject({
      code: "empty",
    });
  });

  it("evicts a failed fetch so a later load can retry", async () => {
    let attempt = 0;
    const provider: PageProvider = {
      count: pageBytes.length,
      async fetchPage(index: number): Promise<Uint8Array> {
        attempt += 1;
        if (attempt === 1) return new Uint8Array([9, 9, 9]); // not an image
        return fixturePage(index);
      },
    };
    const loader = providerComicLoader(provider);
    await expect(loader.loadBlob(entryName(loader, 0))).rejects.toBeInstanceOf(
      PageError,
    );
    // Second load retries and succeeds rather than replaying the failure.
    expect(await loader.loadBlob(entryName(loader, 0))).not.toBeNull();
  });

  it("rejects a non-integer count", () => {
    expect(() =>
      providerComicLoader({
        count: 1.5,
        fetchPage: async () => new Uint8Array(),
      }),
    ).toThrow(RangeError);
  });
});

describe("FoliateHost.open — streamed comic (SPEC §6.4)", () => {
  let dom: DomHandle;
  beforeEach(() => {
    dom = installDom();
  });
  afterEach(() => {
    dom.restore();
  });

  it("opens a page provider as a fixed-layout comic without fetching pages", async () => {
    const provider = fakeProvider();
    const host = new FoliateHost({ mime: CBZ_MIME });

    const handle = await host.open(provider);

    expect(handle.sectionCount).toBe(pageBytes.length);
    expect(handle.fixedLayout).toBe(true);
    // No container attached, so no page is rendered and nothing is fetched.
    expect(provider.fetched).toEqual([]);
    await host.close();
  });
});
