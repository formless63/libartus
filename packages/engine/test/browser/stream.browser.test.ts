/**
 * SPEC §6.4 — a comic streamed page-by-page renders through the same sandbox as
 * a downloaded CBZ.
 *
 * The node suite (`test/page-provider.test.ts`) proves the provider's laziness,
 * prefetch, and per-page guards without a layout engine. This drives the real
 * render in Chromium: a `PageProvider` backed by the `synthetic-panels.cbz`
 * pages is opened and attached, and the first streamed page must reach the
 * content iframe as a blob:-delivered image — nothing here downloads the whole
 * archive.
 */

import { describe, expect, it } from "vitest";
import { providerComicLoader } from "../../src/foliate/page-provider.js";
import type { PageProvider } from "../../src/types.js";
import { openArchive } from "../../src/zip/index.js";
import { CBZ_MIME, syntheticPanelsCbzBytes } from "./support/fixtures.js";
import { openReader } from "./support/reader.js";

/** A provider serving the fixture's pages, counting which indices are fetched. */
async function fixtureProvider(): Promise<
  PageProvider & { readonly fetched: readonly number[] }
> {
  const archive = openArchive(await syntheticPanelsCbzBytes());
  const pages = [...archive.names].sort().map((name) => {
    const bytes = archive.read(name);
    if (!bytes) throw new Error(`missing page ${name}`);
    return bytes;
  });
  const fetched: number[] = [];
  return {
    count: pages.length,
    fetched,
    async fetchPage(index: number): Promise<Uint8Array> {
      fetched.push(index);
      const bytes = pages[index];
      if (!bytes) throw new Error(`no page ${index}`);
      return bytes;
    },
  };
}

describe("streamed comic render (SPEC §6.4)", () => {
  it("renders a streamed page end-to-end without a full download", async () => {
    const provider = await fixtureProvider();
    const errors: unknown[] = [];
    const reader = await openReader(provider, { mime: CBZ_MIME });
    reader.host.on("error", (event) => errors.push(event));
    try {
      // Reaching here means `attach()` mounted the sandboxed renderer and it
      // laid the streamed page out: the §5.2 resource guard rejects any section
      // URL that is not a policy-carrying blob:, so a non-blob delivery would
      // have thrown out of `open()`/`attach()` before this point. A relocation
      // is the renderer's own signal that a page was placed.
      expect(reader.relocations.length).toBeGreaterThan(0);
      expect(errors).toEqual([]);

      // The page was pulled lazily: page 0 (and its prefetch neighbour) fetched,
      // the rest of the six-page archive never touched — no full download.
      expect(provider.fetched).toContain(0);
      expect(provider.fetched.length).toBeLessThan(provider.count);

      // Streamed pages are a fixed-layout comic, one section per page.
      expect(reader.host.book?.sections).toHaveLength(provider.count);
      expect(reader.host.book?.rendition?.layout).toBe("pre-paginated");
    } finally {
      await reader.dispose();
    }
  });

  it("builds one section per streamed page, fixed-layout", async () => {
    const provider = await fixtureProvider();
    const loader = providerComicLoader(provider);
    expect(loader.entries).toHaveLength(provider.count);
    // Nothing was fetched merely by building the loader.
    expect(provider.fetched).toEqual([]);
  });
});
