import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { HttpClient } from "../../src/index.js";
import {
  basicAuthHeader,
  fetchOpdsFeed,
  OpdsHttpError,
} from "../../src/opds/index.js";

function fixture(name: string): string {
  const url = new URL(`../fixtures/opds/${name}`, import.meta.url);
  return readFileSync(fileURLToPath(url), "utf-8");
}

function stubClient(
  status: number,
  body: string,
  capture?: { url?: string; init?: RequestInit },
): HttpClient {
  return {
    async fetch(url: string, init?: RequestInit) {
      if (capture) {
        capture.url = url;
        capture.init = init;
      }
      return new Response(body, { status });
    },
  };
}

describe("fetchOpdsFeed", () => {
  it("fetches via the injected HttpClient and parses the body", async () => {
    const client = stubClient(200, fixture("navigation-simple.xml"));
    const feed = await fetchOpdsFeed(client, "https://example.invalid/opds");
    expect(feed.title).toBe("Endpaper Test Library — Root Catalog");
    expect(feed.entries).toHaveLength(3);
  });

  it("passes the request url and init through to the HttpClient untouched", async () => {
    const capture: { url?: string; init?: RequestInit } = {};
    const client = stubClient(200, fixture("navigation-simple.xml"), capture);
    const init = {
      headers: { Authorization: basicAuthHeader("alice", "s3cret") },
    };
    await fetchOpdsFeed(client, "https://example.invalid/opds", init);
    expect(capture.url).toBe("https://example.invalid/opds");
    expect(capture.init).toBe(init);
  });

  it("throws OpdsHttpError on a non-2xx response instead of trying to parse the body", async () => {
    const client = stubClient(401, "<html>not opds</html>");
    await expect(
      fetchOpdsFeed(client, "https://example.invalid/opds"),
    ).rejects.toThrow(OpdsHttpError);
  });
});

describe("basicAuthHeader", () => {
  it("base64-encodes user:pass as a Basic auth header value", () => {
    const header = basicAuthHeader("alice", "s3cret");
    expect(header).toBe(
      `Basic ${Buffer.from("alice:s3cret", "utf-8").toString("base64")}`,
    );
  });
});
