import { describe, expect, it, vi } from "vitest";
import { createWebHttpClient, toRequestUrl } from "./webHttpClient";

describe("toRequestUrl (dev proxy rewrite)", () => {
  it("rewrites a known preset origin onto the dev-proxy path in dev", () => {
    expect(toRequestUrl("https://www.gutenberg.org/ebooks.opds/", true)).toBe(
      "/opds/gutenberg/ebooks.opds/",
    );
    expect(toRequestUrl("https://www.gutenberg.org", true)).toBe(
      "/opds/gutenberg",
    );
  });

  it("passes unknown origins through unchanged", () => {
    expect(toRequestUrl("https://standardebooks.org/feeds/opds", true)).toBe(
      "https://standardebooks.org/feeds/opds",
    );
  });

  it("never rewrites outside dev (production rides the M5 proxy)", () => {
    expect(toRequestUrl("https://www.gutenberg.org/ebooks.opds/", false)).toBe(
      "https://www.gutenberg.org/ebooks.opds/",
    );
  });
});

describe("createWebHttpClient", () => {
  it("applies the rewrite before delegating to fetch", async () => {
    const fetchImpl = vi.fn(async () => new Response("ok"));
    const client = createWebHttpClient({ dev: true, fetchImpl });
    await client.fetch("https://www.gutenberg.org/x", { method: "GET" });
    expect(fetchImpl).toHaveBeenCalledWith("/opds/gutenberg/x", {
      method: "GET",
    });
  });
});
