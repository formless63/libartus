import { describe, expect, it } from "vitest";
import { buildSearchUrl } from "./searchUrl";

describe("buildSearchUrl", () => {
  it("uses the Gutenberg search feed for the gutenberg kind", () => {
    const url = buildSearchUrl({ kind: "gutenberg" }, "austen");
    expect(url).toContain("gutenberg.org");
    expect(url).toContain("query=austen");
  });

  it("fills an OpenSearch template for generic OPDS", () => {
    const url = buildSearchUrl(
      {
        kind: "opds",
        catalogSearchUrl: "https://h/search?q={searchTerms}",
      },
      "dune",
    );
    expect(url).toBe("https://h/search?q=dune");
  });

  it("returns undefined with no query", () => {
    expect(buildSearchUrl({ kind: "gutenberg" }, "   ")).toBeUndefined();
  });

  it("returns undefined for OPDS without a usable template", () => {
    expect(buildSearchUrl({ kind: "opds" }, "x")).toBeUndefined();
    expect(
      buildSearchUrl(
        { kind: "opds", catalogSearchUrl: "https://h/opensearch.xml" },
        "x",
      ),
    ).toBeUndefined();
  });
});
