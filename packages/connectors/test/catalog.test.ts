import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  detectOpdsFlavor,
  fetchCatalog,
  type HttpClient,
  opdsFeedToCatalog,
  parseCatalog,
  parseOpdsFeed,
} from "../src/index.js";

function fixture(dir: string, name: string): string {
  const url = new URL(`./fixtures/${dir}/${name}`, import.meta.url);
  return readFileSync(fileURLToPath(url), "utf-8");
}

function stubClient(
  status: number,
  body: string,
  contentType: string,
): HttpClient {
  return {
    async fetch() {
      return new Response(body, {
        status,
        headers: { "content-type": contentType },
      });
    },
  };
}

describe("detectOpdsFlavor", () => {
  it("routes application/opds+json to OPDS 2.0", () => {
    expect(detectOpdsFlavor("application/opds+json;charset=utf-8")).toBe(
      "opds2",
    );
  });

  it("routes atom+xml to OPDS 1.2", () => {
    expect(detectOpdsFlavor("application/atom+xml;profile=opds-catalog")).toBe(
      "opds1",
    );
  });

  it("falls back to sniffing the body when content-type is absent", () => {
    expect(detectOpdsFlavor(null, '  {"links":[]}')).toBe("opds2");
    expect(detectOpdsFlavor(undefined, '  <?xml version="1.0"?><feed/>')).toBe(
      "opds1",
    );
  });
});

describe("fetchCatalog routing", () => {
  it("parses an Atom response into the common Catalog", async () => {
    const client = stubClient(
      200,
      fixture("opds", "acquisition-basic.xml"),
      "application/atom+xml;profile=opds-catalog;kind=acquisition",
    );
    const cat = await fetchCatalog(client, "https://example.invalid/opds");
    expect(cat.entries[0]?.title).toBe("Pride and Prejudice");
    expect(cat.entries[0]?.acquisitions[0]?.url).toBe("/download/book-1.epub");
  });

  it("parses an OPDS 2.0 JSON response into the common Catalog", async () => {
    const client = stubClient(
      200,
      fixture("opds2", "acquisition.json"),
      "application/opds+json",
    );
    const cat = await fetchCatalog(client, "https://example.invalid/opds2");
    expect(cat.entries[0]?.title).toBe("Pride and Prejudice");
    expect(cat.entries[0]?.series).toBe("Austen Classics");
  });

  it("throws on a non-2xx response", async () => {
    const client = stubClient(500, "boom", "text/plain");
    await expect(
      fetchCatalog(client, "https://example.invalid/opds"),
    ).rejects.toThrow();
  });
});

describe("parseCatalog + opdsFeedToCatalog (OPDS 1.2 → common model)", () => {
  it("maps navigation entries to Catalog.navigation, not entries", () => {
    const cat = opdsFeedToCatalog(
      parseOpdsFeed(fixture("opds", "navigation-simple.xml")),
    );
    expect(cat.entries).toHaveLength(0);
    expect(cat.navigation.map((n) => n.title)).toEqual([
      "Fiction",
      "Non-Fiction",
      "New Arrivals",
    ]);
  });

  it("maps acquisition entries with covers and PSE onto the common model", () => {
    const cat = parseCatalog(
      fixture("opds", "acquisition-basic.xml"),
      "application/atom+xml",
    );
    const book1 = cat.entries[0];
    expect(book1?.authors).toEqual(["Jane Austen"]);
    expect(book1?.coverUrl).toBe("/covers/book-1.jpg");

    // book-3 carries an OPDS-PSE acquisition (pse:count) → stream-pages.
    const streaming = cat.entries
      .flatMap((e) => e.acquisitions)
      .find((a) => a.type === "stream-pages");
    expect(streaming?.pseCount).toBe(24);
  });
});
