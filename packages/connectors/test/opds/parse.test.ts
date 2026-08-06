import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { OpdsParseError, parseOpdsFeed } from "../../src/opds/index.js";

function fixture(name: string): string {
  const url = new URL(`../fixtures/opds/${name}`, import.meta.url);
  return readFileSync(fileURLToPath(url), "utf-8");
}

describe("parseOpdsFeed — navigation-simple.xml", () => {
  const feed = parseOpdsFeed(fixture("navigation-simple.xml"));

  it("parses feed-level metadata", () => {
    expect(feed.id).toBe("urn:uuid:2853ba30-3e92-4102-b0af-9ecc84d6a234");
    expect(feed.title).toBe("Endpaper Test Library — Root Catalog");
    expect(feed.updated).toBe("2024-01-15T09:00:00Z");
    expect(feed.icon).toBe("/favicon.ico");
    expect(feed.authors).toEqual([
      { name: "Endpaper Test Fixtures", uri: "https://example.invalid/" },
    ]);
  });

  it("discovers the OpenSearch description link", () => {
    expect(feed.searchDescriptionUrl).toBe("/opds/search.xml");
  });

  it("parses navigation entries with subsection links", () => {
    expect(feed.entries).toHaveLength(3);
    const fiction = feed.entries[0];
    expect(fiction?.title).toBe("Fiction");
    expect(fiction?.content).toBe("Novels and short story collections.");
    expect(fiction?.links).toEqual([
      {
        rel: "subsection",
        href: "/opds/fiction",
        type: "application/atom+xml;profile=opds-catalog;kind=acquisition",
      },
    ]);
    // Navigation links are not acquisition links.
    expect(fiction?.acquisitionLinks).toEqual([]);
  });

  it("does not misclassify a non-acquisition custom rel", () => {
    const newArrivals = feed.entries[2];
    expect(newArrivals?.title).toBe("New Arrivals");
    expect(newArrivals?.acquisitionLinks).toEqual([]);
    expect(newArrivals?.links[0]?.rel).toBe("http://opds-spec.org/sort/new");
  });
});

describe("parseOpdsFeed — acquisition-basic.xml", () => {
  const feed = parseOpdsFeed(fixture("acquisition-basic.xml"));

  it("parses entries, covers, and dc metadata", () => {
    expect(feed.entries).toHaveLength(3);
    const book1 = feed.entries[0];
    expect(book1?.title).toBe("Pride and Prejudice");
    expect(book1?.authors).toEqual([
      { name: "Jane Austen", uri: "https://example.invalid/authors/austen" },
    ]);
    expect(book1?.language).toBe("en");
    expect(book1?.publisher).toBe("Endpaper Test Press");
    expect(book1?.issued).toBe("1813");
    expect(book1?.identifier).toBe("urn:isbn:9780000000001");
    expect(book1?.coverUrl).toBe("/covers/book-1.jpg");
    expect(book1?.thumbnailUrl).toBe("/covers/book-1-thumb.jpg");
    expect(book1?.categories).toEqual([
      {
        term: "Fiction",
        label: "Fiction",
        scheme: "http://example.invalid/schemes/genre",
      },
      {
        term: "Romance",
        label: "Romance",
        scheme: "http://example.invalid/schemes/genre",
      },
    ]);
  });

  it("classifies acquisition links by kind", () => {
    const book1 = feed.entries[0];
    expect(book1?.acquisitionLinks).toEqual([
      expect.objectContaining({
        rel: "http://opds-spec.org/acquisition/open-access",
        acquisitionKind: "open-access",
        href: "/download/book-1.epub",
      }),
    ]);

    const book2 = feed.entries[1];
    const kinds = book2?.acquisitionLinks.map((l) => l.acquisitionKind).sort();
    expect(kinds).toEqual(["borrow", "sample"]);
  });

  it("captures OPDS-PSE count/lastRead on an acquisition link when present", () => {
    const book3 = feed.entries[2];
    const streamLink = book3?.acquisitionLinks[0];
    expect(streamLink?.pseCount).toBe(24);
    expect(streamLink?.pseLastRead).toBe(3);
  });
});

describe("parseOpdsFeed — pagination-search.xml", () => {
  const feed = parseOpdsFeed(fixture("pagination-search.xml"));

  it("derives pagination links regardless of prev/previous naming", () => {
    expect(feed.pagination).toEqual({
      self: "/opds/new?page=2",
      first: "/opds/new?page=1",
      prev: "/opds/new?page=1",
      next: "/opds/new?page=3",
      last: "/opds/new?page=3",
    });
  });

  it("discovers the OpenSearch description link", () => {
    expect(feed.searchDescriptionUrl).toBe("/opds/search.xml");
  });

  it("collects distinct facet groups", () => {
    expect(feed.facetGroups.sort()).toEqual(["Format", "Language"]);
  });

  it("marks the active facet", () => {
    const facetLinks = feed.links.filter(
      (l) => l.rel === "http://opds-spec.org/facet",
    );
    const active = facetLinks.find((l) => l.activeFacet);
    expect(active?.title).toBe("English");
  });
});

describe("parseOpdsFeed — messy-real-world.xml", () => {
  const feed = parseOpdsFeed(fixture("messy-real-world.xml"));

  it("parses a feed whose atom elements use a non-default namespace prefix", () => {
    expect(feed.id).toBe("tag:example.invalid,2024:messy-feed");
    expect(feed.entries).toHaveLength(3);
  });

  it("decodes entities in feed title", () => {
    expect(feed.title).toBe('Free & Weird Books — "Bargain Bin"');
  });

  it("falls back to dc:creator (non-standard dcterms: prefix) when atom:author is absent", () => {
    const entry = feed.entries[0];
    expect(entry?.authors).toEqual([{ name: "A. N. Onymous" }]);
    expect(entry?.language).toBe("en-GB");
  });

  it("reads CDATA content and ignores unknown vendor elements without failing", () => {
    const entry = feed.entries[0];
    expect(entry?.summary).toContain("raw");
    expect(entry?.summary).toContain("unescaped ampersands");
    // The unknown <vendor:extra> element must not appear anywhere in the typed model
    // and, crucially, must not have caused parsing to throw.
    expect(JSON.stringify(entry)).not.toContain("proprietary blob");
  });

  it("matches acquisition rels case-insensitively but preserves original casing", () => {
    const entry = feed.entries[0];
    expect(entry?.acquisitionLinks).toHaveLength(1);
    expect(entry?.acquisitionLinks[0]?.rel).toBe(
      "HTTP://OPDS-SPEC.ORG/ACQUISITION/OPEN-ACCESS",
    );
    expect(entry?.acquisitionLinks[0]?.acquisitionKind).toBe("OPEN-ACCESS");
  });

  it("does not misclassify a custom vendor rel as an acquisition link", () => {
    const entry = feed.entries[0];
    const vendorLink = entry?.links.find(
      (l) => l.rel === "x-vendor:special-offer",
    );
    expect(vendorLink).toBeDefined();
    expect(
      entry?.acquisitionLinks.some((l) => l.href === "/promo/messy-1"),
    ).toBe(false);
  });

  it("tolerates an entry with no id and no author/summary", () => {
    const entry = feed.entries[1];
    expect(entry?.id).toBeUndefined();
    expect(entry?.title).toBe("Untitled Bundle (Vol. 2)");
    expect(entry?.authors).toEqual([]);
    expect(entry?.acquisitionLinks).toHaveLength(1);
  });

  it("flattens xhtml-typed title content", () => {
    const entry = feed.entries[2];
    expect(entry?.title).toContain("The Quoted");
    expect(entry?.title).toContain("(Annotated)");
    expect(entry?.content).toBe(
      "Plain text content sitting alongside an xhtml title.",
    );
    expect(entry?.thumbnailUrl).toBe("/covers/messy-3-thumb.jpg");
  });

  it("parses a bare acquisition rel with no subtype suffix", () => {
    const entry = feed.entries[2];
    expect(entry?.acquisitionLinks[0]?.acquisitionKind).toBe("");
  });
});

describe("parseOpdsFeed — error handling", () => {
  it("throws OpdsParseError for malformed XML", () => {
    expect(() => parseOpdsFeed("<feed><entry><title>unclosed")).toThrow(
      OpdsParseError,
    );
  });

  it("throws OpdsParseError when the root <feed> element is missing", () => {
    expect(() =>
      parseOpdsFeed('<?xml version="1.0"?><rss><channel/></rss>'),
    ).toThrow(OpdsParseError);
  });

  it("rejects a feed carrying a DOCTYPE with a billion-laughs-style entity bomb", () => {
    // Classic exponential entity-expansion payload: each level references the
    // previous one 10x. If this ever reached the XML parser unbounded it
    // would blow up to gigabytes of expanded text; it must be rejected before
    // parsing is attempted at all.
    const bomb = `<?xml version="1.0"?>
<!DOCTYPE feed [
  <!ENTITY lol0 "lol">
  <!ENTITY lol1 "&lol0;&lol0;&lol0;&lol0;&lol0;&lol0;&lol0;&lol0;&lol0;&lol0;">
  <!ENTITY lol2 "&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;&lol1;">
  <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
]>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>&lol3;</title>
</feed>`;

    expect(() => parseOpdsFeed(bomb)).toThrow(OpdsParseError);
    expect(() => parseOpdsFeed(bomb)).toThrow(/DOCTYPE/);
  });

  it("rejects a feed with an empty/benign DOCTYPE (no legitimate use case, regardless of payload)", () => {
    const benign = `<?xml version="1.0"?>
<!DOCTYPE feed>
<feed xmlns="http://www.w3.org/2005/Atom"><title>Hello</title></feed>`;

    expect(() => parseOpdsFeed(benign)).toThrow(OpdsParseError);
  });

  it("still parses normal feeds with standard predefined/numeric entities and no DOCTYPE", () => {
    // Regression guard: the DOCTYPE rejection must not disturb ordinary
    // entity decoding (&amp;, &#8212;, ...) in feeds that carry no DTD at all.
    const feed = parseOpdsFeed(fixture("messy-real-world.xml"));
    expect(feed.title).toBe('Free & Weird Books — "Bargain Bin"');
  });
});
