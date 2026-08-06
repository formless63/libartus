import { KomgaConnector } from "@libartus/connectors";
import { isPageProvider, providerComicLoader } from "@libartus/engine";
import { describe, expect, it } from "vitest";
import type { ProxyConfig } from "../connectors/webHttpClient";
import {
  createKomgaConnector,
  komgaBookId,
  komgaBookProvider,
  resolveKomgaCatalog,
  streamAcquisition,
} from "./komga";

const PROXY: ProxyConfig = {
  syncServerUrl: "https://sync.example",
  sourceId: "komga",
  baseUrl: "https://books.example",
  token: "DEVICE-TOKEN",
};

/** 1×1 PNG signature — enough for the engine's image sniff to accept a page. */
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0,
]);

interface Call {
  readonly url: string;
  readonly method: string;
  readonly init?: RequestInit;
}

/** A fetch fake that records calls and routes Komga responses by URL suffix. */
function fakeKomga() {
  const calls: Call[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", init });
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    if (url.endsWith("/api/v1/libraries")) {
      return json([{ id: "lib1", name: "Comics" }]);
    }
    if (url.includes("/api/v1/series?")) {
      return json({ content: [{ id: "s1", name: "Series One" }] });
    }
    if (url.endsWith("/api/v1/series/s1/books")) {
      return json({
        content: [
          {
            id: "b1",
            name: "Book One",
            seriesTitle: "Series One",
            media: { mediaType: "application/zip", pagesCount: 3 },
            metadata: { title: "Book One", authors: [] },
          },
        ],
      });
    }
    if (url.endsWith("/api/v1/books/b1/pages/1")) {
      return new Response(PNG, { status: 200 });
    }
    if (url.endsWith("/api/v1/books/b1/read-progress")) {
      return new Response(null, { status: 204 });
    }
    if (url.endsWith("/api/v1/books/b1")) {
      return json({
        id: "b1",
        name: "Book One",
        media: { pagesCount: 3 },
        metadata: { title: "Book One", authors: [] },
        readProgress: { page: 2, completed: false },
      });
    }
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("resolveKomgaCatalog (Komga native browse via proxy, §6.6)", () => {
  it("lists libraries as navigation at the root", async () => {
    const { impl, calls } = fakeKomga();
    const connector = createKomgaConnector(PROXY, impl);
    const catalog = await resolveKomgaCatalog(connector);
    expect(catalog.navigation.map((n) => n.href)).toEqual([
      "komga:library/lib1",
    ]);
    // Browse traffic went through the sync proxy, not the book server directly.
    expect(calls[0]?.url).toBe(
      "https://sync.example/proxy/komga/api/v1/libraries",
    );
  });

  it("lists a library's series as entries", async () => {
    const { impl } = fakeKomga();
    const connector = createKomgaConnector(PROXY, impl);
    const catalog = await resolveKomgaCatalog(connector, "komga:library/lib1");
    expect(catalog.entries.map((e) => e.id)).toEqual(["komga:series/s1"]);
  });

  it("lists a series' books with a streamable acquisition", async () => {
    const { impl } = fakeKomga();
    const connector = createKomgaConnector(PROXY, impl);
    const catalog = await resolveKomgaCatalog(connector, "komga:series/s1");
    const [entry] = catalog.entries;
    expect(komgaBookId(entry as never)).toBe("b1");
    const stream = streamAcquisition(entry as never);
    expect(stream?.type).toBe("stream-pages");
    expect(stream?.pseCount).toBe(3);
  });
});

describe("komgaBookProvider (PSE streaming through the proxy, §6.4)", () => {
  it("streams page bytes lazily via the proxy with the device bearer, 0→1 based", async () => {
    const { impl, calls } = fakeKomga();
    const connector = createKomgaConnector(PROXY, impl);
    const provider = await komgaBookProvider(connector, "b1", 3);

    expect(provider.count).toBe(3);
    // Structurally a PageProvider the engine's comic host consumes (§2 boundary).
    expect(isPageProvider(provider)).toBe(true);

    // Nothing fetched until a page is pulled.
    const before = calls.length;
    const bytes = await provider.fetchPage(0);
    expect(calls.length).toBe(before + 1);

    const pageCall = calls.at(-1);
    // 0-based fetchPage(0) → Komga's 1-based native endpoint, via the proxy URL.
    expect(pageCall?.url).toBe(
      "https://sync.example/proxy/komga/api/v1/books/b1/pages/1",
    );
    const sent = new Headers(pageCall?.init?.headers);
    expect(sent.get("authorization")).toBe("Bearer DEVICE-TOKEN");
    expect(bytes).toEqual(PNG);
  });

  it("feeds the engine's streamed-comic loader, which pulls a page on demand", async () => {
    const { impl } = fakeKomga();
    const connector = createKomgaConnector(PROXY, impl);
    const provider = await komgaBookProvider(connector, "b1", 3);
    // The engine wraps the same provider; loading a page yields a real image
    // Blob — proving the PSE→engine wiring streams end to end.
    const loader = providerComicLoader(provider);
    expect(loader.entries).toHaveLength(3);
    const firstName = loader.entries[0]?.filename ?? "";
    const blob = await loader.loadBlob(firstName);
    expect(blob?.type).toBe("image/png");
  });
});

describe("Komga read-progress round-trip through the proxy (§6.6)", () => {
  it("gets and updates page-accurate progress via the proxy", async () => {
    const { impl, calls } = fakeKomga();
    const connector = createKomgaConnector(PROXY, impl);

    const progress = await connector.getProgress("b1");
    expect(progress).toMatchObject({ page: 2, completed: false });

    await connector.updateProgress("b1", { page: 3, completed: true });
    const patch = calls.at(-1);
    expect(patch?.method).toBe("PATCH");
    expect(patch?.url).toBe(
      "https://sync.example/proxy/komga/api/v1/books/b1/read-progress",
    );
  });
});

describe("createKomgaConnector", () => {
  it("returns a KomgaConnector bound to the proxied client", () => {
    const connector = createKomgaConnector(PROXY);
    expect(connector).toBeInstanceOf(KomgaConnector);
    expect(connector.authenticated).toBe(true);
  });
});
