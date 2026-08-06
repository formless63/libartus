// @vitest-environment happy-dom
/**
 * Durable automated check for the SPEC §13 M2 acceptance line: "library
 * virtualized at 5k synthetic entries without jank". This is the *invariant*
 * half of that check (M2-12) — the part a fast, headless suite can assert on
 * every `pnpm check` run, forever, without a browser: given 5,000 items, the
 * grid mounts only a small, bounded window of DOM cells, not 5,000 of them.
 * The frame-timing/scroll-jank half needs a real browser and lives in the
 * standalone Playwright script instead (`apps/web/perf/README.md`).
 *
 * `LibraryGrid.test.tsx` mocks `useVirtualizer` out entirely because
 * happy-dom never runs real layout, so a real virtualizer's initial
 * `offsetHeight`/`offsetWidth` read comes back `0` and it windows down to
 * nothing (see that file's docblock). This suite deliberately does NOT mock
 * it: `@tanstack/virtual-core`'s `getRect` (the only thing it needs to
 * compute a visible window here, since `LibraryGrid` uses fixed
 * `estimateSize`, never `measureElement`) reads exactly `offsetHeight` /
 * `offsetWidth` off the scroll element, synchronously, independent of
 * `ResizeObserver` (it degrades gracefully — see `observeElementRect` in
 * virtual-core — when `ResizeObserver` is undefined, which happy-dom's is).
 * Stubbing those two getters on `HTMLElement.prototype` is therefore enough
 * to get the REAL virtualizer producing a REAL bounded window in jsdom/
 * happy-dom, no browser required.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LibraryGrid } from "./LibraryGrid.js";
import type { LibraryItem } from "./types.js";

afterEach(cleanup);

const BOOK_COUNT = 5000;
/**
 * Generous upper bound on mounted `role="gridcell"` nodes: a real viewport at
 * 6 columns with a couple hundred px of overscan mounts a few dozen; 100 is
 * loose enough to not be brittle across cell-height tweaks while still
 * failing hard if virtualization broke (5,000 items -> ~833 rows would mount
 * all of them without a working virtualizer).
 */
const MAX_MOUNTED_CELLS = 100;

function makeItems(count: number): LibraryItem[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `perf-${i}`,
    title: `Perf Book ${i}`,
    authors: ["Perf Author"],
    series: null,
    seriesIndex: null,
    coverPath: null,
  }));
}

/** Stub the scroll container's box size for the duration of `fn`. */
function withStubbedViewport<T>(width: number, height: number, fn: () => T): T {
  const heightDesc = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "offsetHeight",
  );
  const widthDesc = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "offsetWidth",
  );
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    value: height,
  });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    value: width,
  });
  try {
    return fn();
  } finally {
    if (heightDesc) {
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", heightDesc);
    }
    if (widthDesc) {
      Object.defineProperty(HTMLElement.prototype, "offsetWidth", widthDesc);
    }
  }
}

describe("LibraryGrid virtualization invariant (SPEC §13 M2, M2-12)", () => {
  it("mounts a bounded number of DOM cells with 5,000 items, not 5,000 cells", () => {
    withStubbedViewport(1200, 800, () => {
      const items = makeItems(BOOK_COUNT);
      render(<LibraryGrid items={items} onOpenBook={() => {}} columns={6} />);

      const cells = screen.getAllByRole("gridcell");
      expect(cells.length).toBeGreaterThan(0);
      expect(cells.length).toBeLessThan(MAX_MOUNTED_CELLS);
    });
  });

  it("keeps the mounted window bounded and re-windows on scroll", () => {
    withStubbedViewport(1200, 800, () => {
      const items = makeItems(BOOK_COUNT);
      render(<LibraryGrid items={items} onOpenBook={() => {}} columns={6} />);

      const grid = screen.getByRole("grid");
      expect(grid.textContent).toContain("Perf Book 0");
      expect(grid.textContent).not.toContain("Perf Book 4999");

      // Jump the scroll container near the end and fire the scroll event the
      // virtualizer listens on (`element.addEventListener("scroll", ...)`).
      Object.defineProperty(grid, "scrollTop", {
        configurable: true,
        value: 400_000,
      });
      fireEvent.scroll(grid);

      const cells = grid.querySelectorAll('[role="gridcell"]');
      expect(cells.length).toBeGreaterThan(0);
      expect(cells.length).toBeLessThan(MAX_MOUNTED_CELLS);
      expect(grid.textContent).toContain("Perf Book 4999");
      expect(grid.textContent).not.toContain("Perf Book 0");
    });
  });
});
