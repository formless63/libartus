/**
 * Panel-aware navigation (M4-4a, SPEC §5.3 + §8), headless.
 *
 * Drives the {@link PanelNavigator} directly over `synthetic-panels.cbz`, with a
 * byte-level PNG decoder standing in for the browser's `createImageBitmap`
 * (jsdom has none). The controller is renderer-free by design, so a fake
 * `turnPage` that re-invokes `onPageSettled` stands in for foliate's page turn +
 * `relocate` round-trip — which is exactly the seam the comic host wires.
 *
 * Covers: panel order LTR and RTL, panel-step sequencing across a page boundary,
 * the full-page toggle, the p1 splash falling back to a single full-page panel,
 * and a streamed page (real `providerComicLoader`) yielding the same panels as
 * the CBZ blob path.
 */

import { describe, expect, it } from "vitest";
import {
  PanelNavigator,
  type PanelPageSource,
  panelize,
  providerComicLoader,
  type ReadingMode,
} from "../src/index.js";
import type { PanelRelocation } from "../src/types.js";
import { openArchive } from "../src/zip/index.js";
import { fixtureBytes, SYNTHETIC_PANELS_CBZ } from "./fixtures.js";
import { decodePng } from "./png.js";

/** The six fixture pages, in page (sorted) order, as raw PNG bytes. */
const archive = openArchive(await fixtureBytes(SYNTHETIC_PANELS_CBZ));
const PAGES: Uint8Array[] = [...archive.names].sort().map((name) => {
  const bytes = archive.read(name);
  if (!bytes) throw new Error(`missing page ${name}`);
  return bytes;
});

/** Expected panels for a fixture page, straight from the panelizer. */
function expectedPanels(index: number, mode: ReadingMode) {
  const bytes = PAGES[index];
  if (!bytes) throw new Error(`no page ${index}`);
  return panelize(decodePng(bytes), { mode }).panels;
}

/** A page source backed by the decoded CBZ archive — the blob path. */
const blobSource: PanelPageSource = {
  pageCount: () => PAGES.length,
  pageBytes: (index) => {
    const bytes = PAGES[index];
    return bytes
      ? Promise.resolve(bytes)
      : Promise.reject(new Error(`no page ${index}`));
  },
};

/** A page source backed by the real streamed-comic loader — the PSE path. */
function streamSource(onFetch?: (index: number) => void): PanelPageSource {
  const loader = providerComicLoader({
    count: PAGES.length,
    async fetchPage(index: number): Promise<Uint8Array> {
      onFetch?.(index);
      const bytes = PAGES[index];
      if (!bytes) throw new Error(`no page ${index}`);
      return bytes;
    },
  });
  return {
    pageCount: () => PAGES.length,
    pageBytes: (i) => loader.pageBytes(i),
  };
}

interface Harness {
  readonly nav: PanelNavigator;
  readonly emitted: readonly PanelRelocation[];
  readonly last: () => PanelRelocation;
  readonly settle: () => Promise<void>;
  setMode(mode: ReadingMode): void;
  goToPage(index: number): Promise<void>;
}

/**
 * Wrap a navigator with a fake host: `turnPage` moves a page cursor and calls
 * `onPageSettled`, exactly as foliate's `relocate` would after a page turn.
 */
function harness(
  source: PanelPageSource,
  opts: { mode?: ReadingMode; countDecode?: (n: number) => void } = {},
): Harness {
  const emitted: PanelRelocation[] = [];
  let mode: ReadingMode = opts.mode ?? "ltr";
  let page = 0;
  let settle: Promise<void> = Promise.resolve();
  const nav = new PanelNavigator({
    source,
    decode: async (bytes) => {
      opts.countDecode?.(1);
      return decodePng(bytes);
    },
    mode: () => mode,
    turnPage: (direction) => {
      page = Math.max(0, Math.min(source.pageCount() - 1, page + direction));
      settle = nav.onPageSettled(page);
    },
    emit: (payload) => emitted.push(payload),
  });
  return {
    nav,
    emitted,
    last: () => {
      const value = emitted.at(-1);
      if (!value) throw new Error("nothing emitted yet");
      return value;
    },
    settle: () => settle,
    setMode: (next) => {
      mode = next;
    },
    goToPage: async (index) => {
      page = index;
      await nav.onPageSettled(index);
    },
  };
}

/** Step forward through every remaining panel of the current page, collecting rects. */
async function collectPageRects(h: Harness, panelCount: number) {
  const rects = [h.last().rect];
  for (let i = 1; i < panelCount; i++) {
    await h.nav.next();
    rects.push(h.last().rect);
  }
  return rects;
}

describe("PanelNavigator — panel order (SPEC §5.3 step 6)", () => {
  // p2 is a 2×2 page whose LTR and RTL orders differ.
  const P2 = 1;

  for (const mode of ["ltr", "rtl"] as const) {
    it(`walks p2's panels in ${mode} reading order`, async () => {
      const h = harness(blobSource, { mode });
      await h.nav.enable();
      await h.goToPage(P2);

      const panels = expectedPanels(P2, mode);
      const rects = await collectPageRects(h, panels.length);

      expect(rects).toEqual(panels);
      expect(h.last().mode).toBe(mode);
      expect(h.last().panelCount).toBe(panels.length);
      expect(h.last().panel).toBe(panels.length);
    });
  }
});

describe("PanelNavigator — page-boundary sequencing (SPEC §8)", () => {
  const P2 = 1;
  const P3 = 2;

  it("advances past the last panel to the next page's first panel", async () => {
    const h = harness(blobSource);
    await h.nav.enable();
    await h.goToPage(P2);

    const p2 = expectedPanels(P2, "ltr");
    for (let i = 1; i < p2.length; i++) await h.nav.next();
    expect(h.last().page).toBe(P2 + 1);
    expect(h.last().panel).toBe(p2.length);

    // On the last panel: advance crosses the boundary.
    await h.nav.next();
    await h.settle();
    expect(h.last().page).toBe(P3 + 1);
    expect(h.last().panel).toBe(1);
    expect(h.last().rect).toEqual(expectedPanels(P3, "ltr")[0]);
  });

  it("retreats from the first panel to the previous page's last panel", async () => {
    const h = harness(blobSource);
    await h.nav.enable();
    await h.goToPage(P3);

    await h.nav.prev();
    await h.settle();
    const p2 = expectedPanels(P2, "ltr");
    expect(h.last().page).toBe(P2 + 1);
    expect(h.last().panel).toBe(p2.length);
    expect(h.last().rect).toEqual(p2.at(-1));
  });
});

describe("PanelNavigator — full-page toggle (SPEC §8 long-press)", () => {
  const P2 = 1;

  it("shows the whole page, then resumes the same panel", async () => {
    const h = harness(blobSource);
    await h.nav.enable();
    await h.goToPage(P2);
    const firstPanel = expectedPanels(P2, "ltr")[0];

    await h.nav.setFullPage(true);
    expect(h.last().fullPage).toBe(true);
    expect(h.last().rect).toEqual({ x: 0, y: 0, width: 1, height: 1 });

    await h.nav.setFullPage(false);
    expect(h.last().fullPage).toBe(false);
    expect(h.last().rect).toEqual(firstPanel);
  });

  it("turns the whole page while full-page is active", async () => {
    const h = harness(blobSource);
    await h.nav.enable();
    await h.goToPage(P2);
    await h.nav.toggleFullPage();

    const before = h.last().page;
    await h.nav.next();
    await h.settle();
    expect(h.last().page).toBe(before + 1);
    expect(h.last().fullPage).toBe(true);
    expect(h.last().rect).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });
});

describe("PanelNavigator — fallback page (SPEC §5.3 step 7)", () => {
  it("treats the p1 splash as a single full-page panel", async () => {
    const h = harness(blobSource);
    await h.nav.enable(); // lands page 0 = p1
    const relocation = h.last();
    expect(relocation.page).toBe(1);
    expect(relocation.fallback).toBe(true);
    expect(relocation.panelCount).toBe(1);
    expect(relocation.rect).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });
});

describe("PanelNavigator — caching (SPEC §5.3 step 8)", () => {
  it("decodes a page once across re-visits", async () => {
    let decodes = 0;
    const h = harness(blobSource, { countDecode: () => (decodes += 1) });
    await h.nav.enable();
    await h.goToPage(1);
    await h.goToPage(0);
    await h.goToPage(1); // p1 revisited: served from cache
    expect(decodes).toBe(2); // page 0 and page 1, each once
  });
});

describe("PanelNavigator — streamed page equals blob page (SPEC §6.4)", () => {
  const P2 = 1;

  it("yields identical panels from a PageProvider and a CBZ blob", async () => {
    const fetched: number[] = [];
    const blob = harness(blobSource);
    const stream = harness(streamSource((i) => fetched.push(i)));

    for (const h of [blob, stream]) {
      await h.nav.enable();
      await h.goToPage(P2);
      await collectPageRects(h, expectedPanels(P2, "ltr").length);
    }

    expect(stream.emitted).toEqual(blob.emitted);
    expect(fetched).toContain(P2); // the streamed path really fetched the page
  });
});
