/**
 * Komga adapter tests — SPEC §6.6. Fixture-based: canned responses recorded
 * from the live dev container (`test/fixtures/komga/`, real JSON), routed by URL
 * path through a stub HttpClient that also records each call.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  type HttpClient,
  KomgaConnector,
  KomgaError,
} from "../../src/index.js";

function fixture(name: string): string {
  const url = new URL(`../fixtures/komga/${name}`, import.meta.url);
  return readFileSync(fileURLToPath(url), "utf-8");
}

interface Recorded {
  url: string;
  method: string;
  headers: Headers;
  body?: string;
}

// Real IDs from the recorded fixtures.
const LIBRARY_ID = "0R7KAH0K5KTG7";
const SERIES_ID = "0R7KAH0THKPJV";
const BOOK_ID = "0R7KAH0TNKVXY";
const BASE = "http://komga.local:25600";

/** Routes requests by URL path to canned Komga fixtures and records each call. */
function komgaStub(): { client: HttpClient; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const client: HttpClient = {
    async fetch(url: string, init?: RequestInit) {
      calls.push({
        url,
        method: init?.method ?? "GET",
        headers: new Headers(init?.headers),
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      const path = new URL(url).pathname;
      const json = (name: string) =>
        new Response(fixture(name), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      if (path === "/api/v1/libraries") return json("libraries.json");
      if (path === "/api/v1/series") return json("series.json");
      if (path === `/api/v1/series/${SERIES_ID}/books`)
        return json("books.json");
      if (path === `/api/v1/books/${BOOK_ID}/pages`) return json("pages.json");
      if (path === `/api/v1/books/${BOOK_ID}`) return json("book.json");
      if (path === `/api/v1/books/${BOOK_ID}/read-progress`)
        return new Response(null, { status: 204 });
      if (path === `/api/v1/books/${BOOK_ID}/file`)
        return new Response("PKfake-cbz", { status: 200 });
      if (path.startsWith(`/api/v1/books/${BOOK_ID}/pages/`))
        return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
          status: 200,
        });
      return new Response("not found", { status: 404 });
    },
  };
  return { client, calls };
}

function apiKeyConnector(): {
  connector: KomgaConnector;
  calls: Recorded[];
} {
  const { client, calls } = komgaStub();
  return {
    connector: new KomgaConnector(client, BASE, { apiKey: "MY-API-KEY" }),
    calls,
  };
}

describe("KomgaConnector auth (§6.6)", () => {
  it("attaches X-API-Key when constructed with an apiKey", async () => {
    const { connector, calls } = apiKeyConnector();
    expect(connector.authenticated).toBe(true);
    await connector.libraries();
    expect(calls[0]?.headers.get("X-API-Key")).toBe("MY-API-KEY");
  });

  it("attaches HTTP Basic when constructed with basic creds", async () => {
    const { client, calls } = komgaStub();
    const connector = new KomgaConnector(client, BASE, {
      basic: { username: "u", password: "p" },
    });
    await connector.libraries();
    // btoa("u:p") === "dTpw"
    expect(calls[0]?.headers.get("Authorization")).toBe("Basic dTpw");
  });

  it("throws before auth is set", async () => {
    const { client } = komgaStub();
    const connector = new KomgaConnector(client, BASE);
    expect(connector.authenticated).toBe(false);
    await expect(connector.libraries()).rejects.toThrow();
  });

  it("advertises page-accurate progress", () => {
    expect(KomgaConnector.progress).toBe("page-accurate");
  });
});

describe("KomgaConnector browse + mapping (§6.6)", () => {
  it("lists libraries and maps one to a nav link", async () => {
    const { connector } = apiKeyConnector();
    const libs = await connector.libraries();
    expect(libs.map((l) => l.name)).toEqual(["Comics"]);
    const first = libs[0];
    expect(first && connector.libraryToNav(first)).toEqual({
      title: "Comics",
      href: `komga:library/${LIBRARY_ID}`,
      rel: "subsection",
    });
  });

  it("unwraps the Page envelope for series and maps to an Entry with cover", async () => {
    const { connector, calls } = apiKeyConnector();
    const series = await connector.series({ libraryId: LIBRARY_ID });
    expect(series.map((s) => s.name)).toEqual(["Synthetic Panels"]);
    // library_id rides as a query param.
    expect(calls[0]?.url).toContain(`library_id=${LIBRARY_ID}`);
    const entry = connector.seriesToEntry(series[0] ?? ({} as never));
    expect(entry.id).toBe(`komga:series/${SERIES_ID}`);
    expect(entry.series).toBe("Synthetic Panels");
    expect(entry.coverUrl).toBe(`${BASE}/api/v1/series/${SERIES_ID}/thumbnail`);
  });

  it("lists a series' books and maps a book to download + stream-pages", async () => {
    const { connector } = apiKeyConnector();
    const books = await connector.books(SERIES_ID);
    expect(books.length).toBe(1);
    const entry = connector.bookToEntry(books[0] ?? ({} as never));
    expect(entry.id).toBe(`komga:book/${BOOK_ID}`);
    expect(entry.series).toBe("Synthetic Panels");
    expect(entry.seriesIndex).toBe(1);

    const download = entry.acquisitions.find((a) => a.type === "download");
    expect(download?.url).toBe(`${BASE}/api/v1/books/${BOOK_ID}/file`);
    expect(download?.mime).toBe("application/zip");

    const stream = entry.acquisitions.find((a) => a.type === "stream-pages");
    expect(stream?.pseCount).toBe(6);
    // Native page template is 1-based (Komga); consumed via bookPageProvider.
    expect(stream?.url).toBe(
      `${BASE}/api/v1/books/${BOOK_ID}/pages/{pageNumber}`,
    );
  });

  it("reads the page manifest", async () => {
    const { connector } = apiKeyConnector();
    const pages = await connector.bookPages(BOOK_ID);
    expect(pages.length).toBe(6);
    expect(pages[0]?.number).toBe(1);
    expect(pages[0]?.mediaType).toBe("image/png");
  });
});

describe("KomgaConnector page streaming (§6.4/§6.6)", () => {
  it("builds a 0-based PageProvider that hits the 1-based native endpoint", async () => {
    const { connector, calls } = apiKeyConnector();
    const provider = await connector.bookPageProvider(BOOK_ID, 6);
    expect(provider.count).toBe(6);

    const bytes = await provider.fetchPage(0);
    expect(bytes).toBeInstanceOf(Uint8Array);
    // fetchPage(0) → server page 1.
    const pageCall = calls.find((c) =>
      c.url.endsWith(`/api/v1/books/${BOOK_ID}/pages/1`),
    );
    expect(pageCall).toBeDefined();
    expect(pageCall?.headers.get("X-API-Key")).toBe("MY-API-KEY");

    await provider.fetchPage(5);
    expect(calls.some((c) => c.url.endsWith(`/pages/6`))).toBe(true);
  });

  it("derives the page count from the book when not given", async () => {
    const { connector } = apiKeyConnector();
    const provider = await connector.bookPageProvider(BOOK_ID);
    expect(provider.count).toBe(6);
  });

  it("downloadBook returns the raw response body", async () => {
    const { connector } = apiKeyConnector();
    const res = await connector.downloadBook(BOOK_ID);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("fake-cbz");
  });
});

describe("KomgaConnector two-way page-accurate progress (§6.6)", () => {
  it("PATCHes read progress with the page number", async () => {
    const { connector, calls } = apiKeyConnector();
    await connector.updateProgress(BOOK_ID, { page: 4 });
    const patch = calls.find(
      (c) =>
        c.method === "PATCH" &&
        c.url.endsWith(`/api/v1/books/${BOOK_ID}/read-progress`),
    );
    expect(patch).toBeDefined();
    expect(JSON.parse(patch?.body ?? "{}")).toEqual({ page: 4 });
  });

  it("reads embedded read progress from the book DTO", async () => {
    const { client, calls } = komgaStub();
    // Serve the progress-carrying book fixture for the book GET.
    const wrapped: HttpClient = {
      fetch(url, init) {
        if (new URL(url).pathname === `/api/v1/books/${BOOK_ID}`)
          return Promise.resolve(
            new Response(fixture("book-with-progress.json"), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          );
        return client.fetch(url, init);
      },
    };
    void calls;
    const connector = new KomgaConnector(wrapped, BASE, {
      apiKey: "MY-API-KEY",
    });
    const progress = await connector.getProgress(BOOK_ID);
    expect(progress?.page).toBe(2);
    expect(progress?.completed).toBe(false);
  });
});

describe("KomgaError", () => {
  it("wraps a non-2xx API response", async () => {
    const client: HttpClient = {
      async fetch() {
        return new Response("boom", { status: 500 });
      },
    };
    const connector = new KomgaConnector(client, BASE, { apiKey: "k" });
    await expect(connector.libraries()).rejects.toBeInstanceOf(KomgaError);
  });
});
