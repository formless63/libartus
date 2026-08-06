/**
 * OPDS-PSE + PageProvider tests — SPEC §6.4 (M4-2).
 *
 * Covers the whole page-streaming path with fixtures + a stub HttpClient:
 *  - an OPDS-PSE acquisition (from the recorded `acquisition-basic.xml` feed)
 *    surfaces as a `stream-pages` acquisition carrying `pseCount`/`pseLastRead`;
 *  - a `PageProvider` built from that acquisition fetches page N (0-based) over
 *    the injected transport, resolving the `{pageNumber}` template;
 *  - `indexOffset` maps a 0-based provider onto a 1-based native endpoint
 *    (Komga); out-of-range indices and non-2xx responses reject.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  fillPageTemplate,
  type HttpClient,
  opdsFeedToCatalog,
  PageFetchError,
  pageProviderFromAcquisition,
  pageProviderFromTemplate,
  parseOpdsFeed,
} from "../src/index.js";
import type { Acquisition } from "../src/model.js";

function fixture(rel: string): string {
  const url = new URL(`./fixtures/${rel}`, import.meta.url);
  return readFileSync(fileURLToPath(url), "utf-8");
}

interface Recorded {
  url: string;
  headers: Headers;
}

/** Serves fixed image bytes for any page URL and records each request. */
function pageStub(bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47])): {
  client: HttpClient;
  calls: Recorded[];
} {
  const calls: Recorded[] = [];
  const client: HttpClient = {
    async fetch(url, init) {
      calls.push({ url, headers: new Headers(init?.headers) });
      // Copy into a fresh ArrayBuffer so the Response owns its bytes.
      return new Response(bytes.slice(), { status: 200 });
    },
  };
  return { client, calls };
}

describe("OPDS-PSE acquisition mapping (§6.4)", () => {
  it("maps a pse:count/pse:lastRead link to a stream-pages acquisition", () => {
    const feed = parseOpdsFeed(fixture("opds/acquisition-basic.xml"));
    const catalog = opdsFeedToCatalog(feed);
    const comic = catalog.entries.find(
      (e) => e.title === "Streaming Comic Example",
    );
    const stream = comic?.acquisitions.find((a) => a.type === "stream-pages");
    expect(stream).toBeDefined();
    expect(stream?.pseCount).toBe(24);
    expect(stream?.pseLastRead).toBe(3);
    expect(stream?.url).toBe("/stream/book-3/{pageNumber}");
    expect(stream?.mime).toBe("image/jpeg");
  });
});

describe("fillPageTemplate (§6.4)", () => {
  it("substitutes every {pageNumber} token", () => {
    expect(fillPageTemplate("/s/{pageNumber}", 0)).toBe("/s/0");
    expect(fillPageTemplate("/a/{pageNumber}?p={pageNumber}", 5)).toBe(
      "/a/5?p=5",
    );
  });
});

describe("pageProviderFromAcquisition (§6.4)", () => {
  const acq: Acquisition = {
    type: "stream-pages",
    mime: "image/jpeg",
    url: "/stream/book-3/{pageNumber}",
    pseCount: 24,
    pseLastRead: 3,
  };

  it("exposes count + 0-based lastRead from the acquisition", () => {
    const { client } = pageStub();
    const provider = pageProviderFromAcquisition(client, acq);
    expect(provider.count).toBe(24);
    expect(provider.lastRead).toBe(3);
  });

  it("fetches page N with the 0-based template resolved", async () => {
    const { client, calls } = pageStub();
    const provider = pageProviderFromAcquisition(client, acq);
    const first = await provider.fetchPage(0);
    expect(first).toBeInstanceOf(Uint8Array);
    expect(first.length).toBe(4);
    expect(calls[0]?.url).toBe("/stream/book-3/0");
    await provider.fetchPage(23);
    expect(calls[1]?.url).toBe("/stream/book-3/23");
  });

  it("rejects an out-of-range index without touching the network", async () => {
    const { client, calls } = pageStub();
    const provider = pageProviderFromAcquisition(client, acq);
    await expect(provider.fetchPage(24)).rejects.toBeInstanceOf(RangeError);
    await expect(provider.fetchPage(-1)).rejects.toBeInstanceOf(RangeError);
    expect(calls.length).toBe(0);
  });

  it("attaches provided headers to every page request", async () => {
    const { client, calls } = pageStub();
    const provider = pageProviderFromAcquisition(client, acq, {
      headers: { "X-API-Key": "secret" },
    });
    await provider.fetchPage(1);
    expect(calls[0]?.headers.get("X-API-Key")).toBe("secret");
  });

  it("throws on a non-stream acquisition or a missing count", () => {
    const { client } = pageStub();
    const download: Acquisition = {
      type: "download",
      mime: "application/epub+zip",
      url: "/d.epub",
    };
    expect(() => pageProviderFromAcquisition(client, download)).toThrow();
    const noCount: Acquisition = {
      type: "stream-pages",
      mime: "",
      url: "/s/{pageNumber}",
    };
    expect(() => pageProviderFromAcquisition(client, noCount)).toThrow();
  });
});

describe("pageProviderFromTemplate indexOffset (native 1-based, §6.6)", () => {
  it("maps a 0-based fetchPage onto a 1-based endpoint", async () => {
    const { client, calls } = pageStub();
    const provider = pageProviderFromTemplate(
      client,
      "/api/v1/books/B/pages/{pageNumber}",
      6,
      { indexOffset: 1 },
    );
    await provider.fetchPage(0);
    await provider.fetchPage(5);
    expect(calls[0]?.url).toBe("/api/v1/books/B/pages/1");
    expect(calls[1]?.url).toBe("/api/v1/books/B/pages/6");
  });
});

describe("PageFetchError", () => {
  it("wraps a non-2xx page response", async () => {
    const client: HttpClient = {
      async fetch() {
        return new Response("nope", { status: 403 });
      },
    };
    const provider = pageProviderFromTemplate(client, "/s/{pageNumber}", 3);
    await expect(provider.fetchPage(0)).rejects.toBeInstanceOf(PageFetchError);
  });
});
