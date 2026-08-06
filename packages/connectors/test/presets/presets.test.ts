import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  browseGutenberg,
  browseStandardEbooks,
  gutenbergSearchUrl,
  gutenbergSource,
  type HttpClient,
  searchGutenberg,
  standardEbooksAuthHeader,
  standardEbooksSource,
} from "../../src/index.js";

function fixture(name: string): string {
  const url = new URL(`../fixtures/presets/${name}`, import.meta.url);
  return readFileSync(fileURLToPath(url), "utf-8");
}

/** Captures every request the connector makes for assertions. */
function recordingClient(
  body: string,
  status = 200,
): {
  client: HttpClient;
  calls: Array<{ url: string; init?: RequestInit }>;
} {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const client: HttpClient = {
    async fetch(url: string, init?: RequestInit) {
      calls.push({ url, init });
      return new Response(body, {
        status,
        headers: { "content-type": "application/atom+xml" },
      });
    },
  };
  return { client, calls };
}

describe("Gutenberg preset (§6.7)", () => {
  it("exposes a keyless source descriptor", () => {
    const src = gutenbergSource();
    expect(src.kind).toBe("gutenberg");
    expect(src.progress).toBe("none");
    expect(src.baseUrl).toContain("gutenberg.org");
  });

  it("builds an encoded search URL", () => {
    expect(gutenbergSearchUrl("jules verne")).toBe(
      "https://www.gutenberg.org/ebooks/search.opds/?query=jules%20verne",
    );
  });

  it("browses a real (recorded) Gutenberg ebook feed into the common model", async () => {
    const { client, calls } = recordingClient(fixture("gutenberg-ebook.xml"));
    const cat = await browseGutenberg(client);
    // Default browse hits the root feed with no auth header.
    expect(calls[0]?.url).toBe("https://www.gutenberg.org/ebooks.opds/");
    expect(calls[0]?.init).toBeUndefined();

    const book = cat.entries[0];
    expect(book?.title).toBe("Around the World in Eighty Days");
    expect(book?.authors).toEqual(["Verne, Jules"]);
    expect(book?.coverUrl).toBe(
      "https://www.gutenberg.org/cache/epub/103/pg103.cover.medium.jpg",
    );
    // Three real acquisition links, all whole-file downloads.
    expect(book?.acquisitions).toHaveLength(3);
    expect(book?.acquisitions.every((a) => a.type === "download")).toBe(true);
    expect(book?.acquisitions[0]?.mime).toBe("application/epub+zip");
  });

  it("searches by query", async () => {
    const { client, calls } = recordingClient(fixture("gutenberg-ebook.xml"));
    await searchGutenberg(client, "verne");
    expect(calls[0]?.url).toBe(
      "https://www.gutenberg.org/ebooks/search.opds/?query=verne",
    );
  });
});

describe("Standard Ebooks preset (§6.8)", () => {
  it("exposes a source descriptor", () => {
    const src = standardEbooksSource();
    expect(src.kind).toBe("standard-ebooks");
    expect(src.baseUrl).toBe("https://standardebooks.org/feeds/opds");
  });

  it("builds HTTP Basic auth from a patron email with an EMPTY password", () => {
    // Verified live: realm asks for the Patrons Circle email, empty password.
    const header = standardEbooksAuthHeader("patron@example.com");
    expect(header).toBe(
      `Basic ${Buffer.from("patron@example.com:", "utf-8").toString("base64")}`,
    );
  });

  it("sends no Authorization header when browsing unauthenticated", async () => {
    const { client, calls } = recordingClient(fixture("standard-ebooks.xml"));
    await browseStandardEbooks(client);
    const headers = new Headers(calls[0]?.init?.headers);
    expect(headers.has("Authorization")).toBe(false);
  });

  it("injects HTTP Basic when credentials are supplied, and parses the catalog", async () => {
    const { client, calls } = recordingClient(fixture("standard-ebooks.xml"));
    const cat = await browseStandardEbooks(client, {
      credentials: { patronEmail: "patron@example.com" },
    });
    const headers = new Headers(calls[0]?.init?.headers);
    expect(headers.get("Authorization")).toBe(
      standardEbooksAuthHeader("patron@example.com"),
    );
    expect(cat.entries.map((e) => e.title)).toEqual([
      "Pride and Prejudice",
      "The Time Machine",
    ]);
    expect(cat.entries[0]?.acquisitions[0]?.url).toContain(
      "pride-and-prejudice.epub",
    );
  });

  it("does not mutate the caller's init object when injecting auth", async () => {
    const { client } = recordingClient(fixture("standard-ebooks.xml"));
    const init: RequestInit = { headers: { "X-Trace": "1" } };
    await browseStandardEbooks(client, {
      init,
      credentials: { patronEmail: "patron@example.com" },
    });
    // Original init untouched (no Authorization leaked back onto it).
    expect(new Headers(init.headers).has("Authorization")).toBe(false);
  });
});
