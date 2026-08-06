import { describe, expect, it } from "vitest";
import { generateBooks } from "./seed";

describe("generateBooks", () => {
  it("generates the requested count with unique ids", () => {
    const books = generateBooks(50, { idPrefix: "t", now: 1000 });
    expect(books).toHaveLength(50);
    expect(new Set(books.map((b) => b.id)).size).toBe(50);
    expect(books[0]?.id).toBe("t-0");
  });

  it("assigns some books to series and leaves others standalone", () => {
    const books = generateBooks(20);
    const withSeries = books.filter((b) => b.series);
    const standalone = books.filter((b) => !b.series);
    expect(withSeries.length).toBeGreaterThan(0);
    expect(standalone.length).toBeGreaterThan(0);
    // Series books carry an index; standalone ones do not.
    expect(withSeries.every((b) => b.seriesIndex !== null)).toBe(true);
    expect(standalone.every((b) => b.seriesIndex === null)).toBe(true);
  });

  it("is deterministic and spreads addedAt for sort coverage", () => {
    const a = generateBooks(5, { now: 10_000 });
    const b = generateBooks(5, { now: 10_000 });
    expect(a).toEqual(b);
    expect(a[0]?.addedAt).toBeGreaterThan(a[4]?.addedAt ?? 0);
  });

  it("scales to the M2-12 5k perf target", () => {
    const books = generateBooks(5000);
    expect(books).toHaveLength(5000);
    expect(new Set(books.map((b) => b.id)).size).toBe(5000);
  });
});
