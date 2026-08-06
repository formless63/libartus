import { describe, expect, it, vi } from "vitest";
import {
  createProxyHttpClient,
  createWebHttpClient,
  type ProxyConfig,
  toProxyUrl,
  toRequestUrl,
} from "./webHttpClient";

const PROXY: ProxyConfig = {
  syncServerUrl: "https://sync.example",
  sourceId: "komga",
  baseUrl: "https://books.example",
  token: "DEVICE-TOKEN",
};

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

describe("toProxyUrl (M5-5 proxy routing, SPEC §7.3)", () => {
  it("re-roots a book-server URL onto the sync proxy path", () => {
    expect(
      toProxyUrl("https://books.example/api/v1/series?library_id=2", PROXY),
    ).toBe("https://sync.example/proxy/komga/api/v1/series?library_id=2");
  });

  it("maps the bare base URL onto the proxy prefix", () => {
    expect(toProxyUrl("https://books.example", PROXY)).toBe(
      "https://sync.example/proxy/komga",
    );
  });

  it("tolerates trailing slashes on the sync + base URLs", () => {
    const proxy: ProxyConfig = {
      ...PROXY,
      syncServerUrl: "https://sync.example/",
      baseUrl: "https://books.example/",
    };
    expect(toProxyUrl("https://books.example/api/x", proxy)).toBe(
      "https://sync.example/proxy/komga/api/x",
    );
  });

  it("passes through a URL not under the source base (defensive)", () => {
    expect(toProxyUrl("https://elsewhere.example/x", PROXY)).toBe(
      "https://elsewhere.example/x",
    );
  });
});

describe("createProxyHttpClient (SPEC §7.3 / §10.2)", () => {
  it("rewrites the URL and carries only the sync-server device bearer", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = vi.fn(
      async (url: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response("ok");
      },
    );
    const client = createProxyHttpClient(PROXY, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await client.fetch("https://books.example/api/v1/books/7/pages/1");

    expect(calls[0]?.url).toBe(
      "https://sync.example/proxy/komga/api/v1/books/7/pages/1",
    );
    const sent = new Headers(calls[0]?.init?.headers);
    expect(sent.get("authorization")).toBe("Bearer DEVICE-TOKEN");
  });

  it("NEVER lets a book-server credential leave the client (no-secret invariant)", async () => {
    const calls: Array<{ init?: RequestInit }> = [];
    const fetchImpl = vi.fn(
      async (_url: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ init });
        return new Response("ok");
      },
    );
    const client = createProxyHttpClient(PROXY, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    // A connector may attach book auth (Basic password, or an X-API-Key). The
    // proxy client must override/drop it so the book secret never leaves.
    await client.fetch("https://books.example/api/v1/me", {
      headers: {
        Authorization: `Basic ${btoa("user:SUPER-SECRET-PASSWORD")}`,
        "X-API-Key": "SECRET-API-KEY",
      },
    });

    const sent = new Headers(calls[0]?.init?.headers);
    expect(sent.get("authorization")).toBe("Bearer DEVICE-TOKEN");
    expect(sent.has("x-api-key")).toBe(false);
    const serialized = JSON.stringify([...sent.entries()]);
    expect(serialized).not.toContain("SUPER-SECRET-PASSWORD");
    expect(serialized).not.toContain("SECRET-API-KEY");
  });
});
