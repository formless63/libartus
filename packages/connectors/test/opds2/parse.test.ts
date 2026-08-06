import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { OpdsParseError, parseOpds2Feed } from "../../src/index.js";

function fixture(name: string): string {
  const url = new URL(`../fixtures/opds2/${name}`, import.meta.url);
  return readFileSync(fileURLToPath(url), "utf-8");
}

describe("parseOpds2Feed — root-navigation.json", () => {
  const cat = parseOpds2Feed(fixture("root-navigation.json"));

  it("maps feed metadata onto the common Catalog", () => {
    expect(cat.title).toBe("Endpaper Test Library — OPDS 2.0 Root");
    expect(cat.id).toBe("urn:uuid:2853ba30-3e92-4102-b0af-9ecc84d6a234");
  });

  it("collects navigation entries and the templated search link", () => {
    expect(cat.navigation.map((n) => n.title)).toEqual([
      "Fiction",
      "Non-Fiction",
      "New Arrivals",
    ]);
    expect(cat.searchUrl).toBe("/opds2/search{?query}");
    expect(cat.entries).toHaveLength(0);
  });
});

describe("parseOpds2Feed — acquisition.json", () => {
  const cat = parseOpds2Feed(fixture("acquisition.json"));

  it("derives pagination from links (previous → prev)", () => {
    expect(cat.pagination).toEqual({
      self: "/opds2/fiction?page=2",
      first: "/opds2/fiction?page=1",
      prev: "/opds2/fiction?page=1",
      next: "/opds2/fiction?page=3",
      last: "/opds2/fiction?page=3",
    });
  });

  it("maps a publication with object author, series, and cover image", () => {
    const book = cat.entries[0];
    expect(book?.title).toBe("Pride and Prejudice");
    expect(book?.id).toBe("urn:isbn:9780000000001");
    expect(book?.authors).toEqual(["Jane Austen"]);
    expect(book?.series).toBe("Austen Classics");
    expect(book?.seriesIndex).toBe(2);
    // First image wins as the cover.
    expect(book?.coverUrl).toBe("/covers/pride.jpg");
    expect(book?.acquisitions).toEqual([
      {
        type: "download",
        mime: "application/epub+zip",
        url: "/download/pride.epub",
      },
    ]);
  });

  it("flattens a mixed string/object author array", () => {
    expect(cat.entries[1]?.authors).toEqual(["H. G. Wells", "An Editor"]);
  });

  it("maps an OPDS-PSE stream link to a stream-pages acquisition with pseCount", () => {
    const comic = cat.entries[2];
    expect(comic?.acquisitions).toEqual([
      {
        type: "stream-pages",
        mime: "image/jpeg",
        url: "/comics/1/page/{pageNumber}",
        pseCount: 24,
      },
    ]);
  });
});

describe("parseOpds2Feed — messy-polymorphic.json", () => {
  const cat = parseOpds2Feed(fixture("messy-polymorphic.json"));

  it("resolves a localized-string title to a value", () => {
    expect(cat.title).toBe("Bargain Bin");
  });

  it("flattens navigation and publications out of groups", () => {
    expect(cat.navigation.map((n) => n.href)).toEqual(["/opds2/messy/all"]);
    expect(cat.entries).toHaveLength(2);
  });

  it("handles a single-value rel array and a bare string series", () => {
    const first = cat.entries[0];
    expect(first?.title).toBe("The Quoted Life (Annotated)");
    expect(first?.series).toBe("Onymous Collected");
    expect(first?.seriesIndex).toBeUndefined();
    // The vendor rel is not an acquisition; the open acquisition rel is.
    expect(first?.acquisitions).toEqual([
      {
        type: "download",
        mime: "application/epub+zip",
        url: "/promo/messy-3.epub",
      },
    ]);
  });

  it("reads series from an array form and an image-rel cover, with no author", () => {
    const second = cat.entries[1];
    expect(second?.authors).toEqual([]);
    expect(second?.series).toBe("Bundles");
    expect(second?.seriesIndex).toBe(5);
    expect(second?.coverUrl).toBe("/covers/messy-4.jpg");
  });
});

describe("parseOpds2Feed — error handling", () => {
  it("throws OpdsParseError on invalid JSON", () => {
    expect(() => parseOpds2Feed("{ not json")).toThrow(OpdsParseError);
  });

  it("throws OpdsParseError when the body is not an object", () => {
    expect(() => parseOpds2Feed("[]")).toThrow(OpdsParseError);
  });

  it("throws OpdsParseError when the required links array is missing", () => {
    expect(() => parseOpds2Feed('{"metadata":{}}')).toThrow(OpdsParseError);
  });

  it("accepts a pre-parsed object as well as a JSON string", () => {
    const cat = parseOpds2Feed({ links: [], metadata: { title: "Empty" } });
    expect(cat.title).toBe("Empty");
    expect(cat.entries).toEqual([]);
  });
});
