import { describe, expect, it } from "vitest";
import { buildLibraryRows, groupBySeries } from "./sections.js";
import type { LibraryItem } from "./types.js";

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

describe("groupBySeries", () => {
  it("clusters series and sorts sections alphabetically, items by index", () => {
    const items = [
      item({ id: "z2", series: "Zed", seriesIndex: 2 }),
      item({ id: "a1", series: "Alpha", seriesIndex: 1 }),
      item({ id: "z1", series: "Zed", seriesIndex: 1 }),
      item({ id: "loose" }),
    ];
    const { sections, standalone } = groupBySeries(items);

    expect(sections.map((s) => s.series)).toEqual(["Alpha", "Zed"]);
    expect(sections[1]?.items.map((i) => i.id)).toEqual(["z1", "z2"]);
    expect(standalone.map((i) => i.id)).toEqual(["loose"]);
  });

  it("treats blank/whitespace series as standalone", () => {
    const { sections, standalone } = groupBySeries([
      item({ id: "a", series: "   " }),
      item({ id: "b", series: "" }),
    ]);
    expect(sections).toHaveLength(0);
    expect(standalone.map((i) => i.id)).toEqual(["a", "b"]);
  });
});

describe("buildLibraryRows", () => {
  it("chunks into cover rows of `columns` when not grouping", () => {
    const items = Array.from({ length: 5 }, (_, i) => item({ id: `b${i}` }));
    const rows = buildLibraryRows(items, { columns: 2, groupBySeries: false });

    expect(rows.every((r) => r.kind === "covers")).toBe(true);
    expect(rows).toHaveLength(3); // 2 + 2 + 1
    expect(rows[2]?.kind === "covers" && rows[2].items).toHaveLength(1);
  });

  it("emits a header before each series' cover rows when grouping", () => {
    const items = [
      item({ id: "a1", series: "Alpha", seriesIndex: 1 }),
      item({ id: "a2", series: "Alpha", seriesIndex: 2 }),
      item({ id: "loose" }),
    ];
    const rows = buildLibraryRows(items, { columns: 3, groupBySeries: true });

    expect(rows[0]).toMatchObject({ kind: "header", label: "Alpha", count: 2 });
    expect(rows[1]?.kind).toBe("covers");
    // Standalone bucket is labelled because it shares the view with a section.
    expect(rows[2]).toMatchObject({ kind: "header", label: "Standalone" });
  });

  it("omits headers entirely for a wholly series-less library", () => {
    const rows = buildLibraryRows([item({ id: "a" }), item({ id: "b" })], {
      columns: 4,
      groupBySeries: true,
    });
    expect(rows.every((r) => r.kind === "covers")).toBe(true);
  });

  it("clamps columns to at least 1", () => {
    const rows = buildLibraryRows([item({ id: "a" }), item({ id: "b" })], {
      columns: 0,
      groupBySeries: false,
    });
    expect(rows).toHaveLength(2);
  });
});
