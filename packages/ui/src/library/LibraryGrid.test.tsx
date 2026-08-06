// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibraryGrid } from "./LibraryGrid.js";
import type { LibraryItem } from "./types.js";

/**
 * happy-dom reports zero layout, so a real `useVirtualizer` would window down
 * to nothing. Replace it with a pass-through that "renders" every row — this
 * test is about the grid's ARIA/keyboard behaviour, not react-virtual's math
 * (covered by its own suite, and unrunnable without real layout — see M2-2).
 */
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: (opts: {
    count: number;
    estimateSize: (i: number) => number;
  }) => ({
    getTotalSize: () => opts.count * 248,
    getVirtualItems: () =>
      Array.from({ length: opts.count }, (_, index) => ({
        index,
        key: index,
        start: index * 248,
        size: opts.estimateSize(index),
      })),
    scrollToIndex: vi.fn(),
  }),
}));

afterEach(cleanup);

function item(over: Partial<LibraryItem> & { id: string }): LibraryItem {
  return {
    title: over.id,
    authors: [],
    series: null,
    seriesIndex: null,
    coverPath: null,
    ...over,
  };
}

const books: LibraryItem[] = [
  item({ id: "a", title: "Alpha", authors: ["Ann"] }),
  item({ id: "b", title: "Bravo", authors: ["Bo"] }),
  item({ id: "c", title: "Charlie" }),
  item({ id: "d", title: "Delta" }),
];

describe("LibraryGrid", () => {
  it("renders an ARIA grid of gridcells with accessible names", () => {
    render(<LibraryGrid items={books} onOpenBook={vi.fn()} columns={2} />);

    expect(screen.getByRole("grid", { name: "Library" })).toBeTruthy();
    expect(screen.getAllByRole("gridcell")).toHaveLength(4);
    expect(screen.getByRole("button", { name: "Alpha by Ann" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Charlie" })).toBeTruthy();
  });

  it("shows an empty state when there are no items", () => {
    render(<LibraryGrid items={[]} onOpenBook={vi.fn()} />);
    expect(screen.getByRole("status").textContent).toContain("No books");
  });

  it("renders series section headings when grouping", () => {
    const grouped: LibraryItem[] = [
      item({ id: "s1", title: "One", series: "Saga", seriesIndex: 1 }),
      item({ id: "s2", title: "Two", series: "Saga", seriesIndex: 2 }),
      item({ id: "x", title: "Loner" }),
    ];
    render(
      <LibraryGrid
        items={grouped}
        onOpenBook={vi.fn()}
        groupBySeries
        columns={3}
      />,
    );
    expect(screen.getByRole("heading", { name: /Saga/ })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Standalone/ })).toBeTruthy();
  });

  it("opens a book on click", () => {
    const onOpen = vi.fn();
    render(<LibraryGrid items={books} onOpenBook={onOpen} columns={2} />);
    fireEvent.click(screen.getByRole("button", { name: "Bravo by Bo" }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }));
  });

  it("uses a roving tabindex: one tab stop, arrows move it", () => {
    render(<LibraryGrid items={books} onOpenBook={vi.fn()} columns={2} />);
    const buttons = screen.getAllByRole("button");
    // Exactly one cell is tabbable initially (the first).
    expect(buttons.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    expect(buttons[0]?.tabIndex).toBe(0);

    const grid = screen.getByRole("grid");
    fireEvent.keyDown(grid, { key: "ArrowRight" });
    expect(buttons[1]?.tabIndex).toBe(0);
    expect(buttons[0]?.tabIndex).toBe(-1);

    fireEvent.keyDown(grid, { key: "ArrowDown" }); // +columns (2) → index 3
    expect(buttons[3]?.tabIndex).toBe(0);

    fireEvent.keyDown(grid, { key: "Home" });
    expect(buttons[0]?.tabIndex).toBe(0);
  });
});
