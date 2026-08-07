// @vitest-environment happy-dom
import type { Annotation, Position } from "@libartus/data";
import { describe, expect, it } from "vitest";
import { createSyncClient } from "./syncClient";

interface Captured {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: string | null;
}

/** A fetch fake that records every request and returns a canned JSON body. */
function recordingFetch(json: unknown = {}): {
  fetchImpl: typeof fetch;
  calls: Captured[];
} {
  const calls: Captured[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    calls.push({
      url: String(url),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : null,
    });
    return new Response(JSON.stringify(json), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const TOKEN = "DEVICE-BEARER-TOKEN";
const BOOK_KEY = "a".repeat(64);

const POSITION: Position = {
  bookId: BOOK_KEY,
  device: "device-1",
  locator: { type: "cfi", value: "epubcfi(/6/2!/4/2)" },
  fraction: 0.42,
  updatedAt: 1000,
};

const ANNOTATION: Annotation = {
  id: "ann-1",
  bookId: BOOK_KEY,
  type: "highlight",
  cfiRange: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
  locator: null,
  color: "#ff0",
  note: null,
  createdAt: 900,
  updatedAt: 1000,
  deletedAt: null,
};

describe("createSyncClient — auth (§10.2)", () => {
  it("sends the sync-server device bearer on every request", async () => {
    const { fetchImpl, calls } = recordingFetch({ positions: [] });
    const client = createSyncClient({
      baseUrl: "https://sync.example",
      token: TOKEN,
      fetchImpl,
    });

    await client.pullPositions(BOOK_KEY);
    await client.pushPosition(BOOK_KEY, {
      device: POSITION.device,
      locator: POSITION.locator,
      fraction: POSITION.fraction,
      updatedAt: POSITION.updatedAt,
    });
    await client.pullAnnotations(BOOK_KEY);
    await client.pushAnnotations(BOOK_KEY, [
      { ...ANNOTATION, bookId: undefined } as never,
    ]);

    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(call.headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
    }
  });

  it("NEVER sends a book-server credential to the sync endpoints", async () => {
    // The client is constructed from ONLY { baseUrl, token }: there is no field,
    // and no code path, that could attach a book-server password/apiKey. This
    // asserts the invariant on the wire for every request the client makes.
    const { fetchImpl, calls } = recordingFetch({
      positions: [],
      annotations: [],
    });
    const client = createSyncClient({
      baseUrl: "https://sync.example",
      token: TOKEN,
      fetchImpl,
    });

    await client.pullPositions(BOOK_KEY);
    await client.pushPosition(BOOK_KEY, {
      device: POSITION.device,
      locator: POSITION.locator,
      fraction: POSITION.fraction,
      updatedAt: POSITION.updatedAt,
    });
    await client.pushAnnotations(BOOK_KEY, [
      { ...ANNOTATION, bookId: undefined } as never,
    ]);

    for (const call of calls) {
      // No book-server auth headers may ride along.
      expect(call.headers.get("x-api-key")).toBeNull();
      expect(call.headers.get("X-API-Key")).toBeNull();
      const auth = call.headers.get("Authorization") ?? "";
      expect(auth.toLowerCase()).not.toContain("basic ");
      // And the serialized body carries no credential-shaped fields.
      const body = (call.body ?? "").toLowerCase();
      expect(body).not.toContain("password");
      expect(body).not.toContain("apikey");
    }
  });
});

describe("createSyncClient — bookKey addressing (§7.3)", () => {
  it("addresses positions and annotations by the content digest in the path", async () => {
    const { fetchImpl, calls } = recordingFetch({
      positions: [],
      annotations: [],
    });
    const client = createSyncClient({
      baseUrl: "https://sync.example/",
      token: TOKEN,
      fetchImpl,
    });

    await client.pullPositions(BOOK_KEY);
    await client.pullAnnotations(BOOK_KEY);

    // Trailing slash on the base is trimmed; the bookKey is the path segment.
    expect(calls[0]?.url).toBe(
      `https://sync.example/api/v1/positions/${BOOK_KEY}`,
    );
    expect(calls[0]?.method).toBe("GET");
    expect(calls[1]?.url).toBe(
      `https://sync.example/api/v1/annotations/${BOOK_KEY}`,
    );
  });

  it("url-encodes an unusual bookKey so it never breaks routing", async () => {
    const { fetchImpl, calls } = recordingFetch({ positions: [] });
    const client = createSyncClient({
      baseUrl: "https://sync.example",
      token: TOKEN,
      fetchImpl,
    });
    await client.pullPositions("a/b c");
    expect(calls[0]?.url).toBe(
      "https://sync.example/api/v1/positions/a%2Fb%20c",
    );
  });
});

describe("createSyncClient — payloads", () => {
  it("returns the server's positions/annotations arrays", async () => {
    const server = recordingFetch({ positions: [POSITION] });
    let client = createSyncClient({
      baseUrl: "https://s",
      token: TOKEN,
      fetchImpl: server.fetchImpl,
    });
    expect(await client.pullPositions(BOOK_KEY)).toEqual([POSITION]);

    const server2 = recordingFetch({ annotations: [ANNOTATION] });
    client = createSyncClient({
      baseUrl: "https://s",
      token: TOKEN,
      fetchImpl: server2.fetchImpl,
    });
    expect(await client.pullAnnotations(BOOK_KEY)).toEqual([ANNOTATION]);
  });

  it("skips the request when there are no annotations to push", async () => {
    const { fetchImpl, calls } = recordingFetch();
    const client = createSyncClient({
      baseUrl: "https://s",
      token: TOKEN,
      fetchImpl,
    });
    await client.pushAnnotations(BOOK_KEY, []);
    expect(calls).toHaveLength(0);
  });

  it("throws on a non-2xx response", async () => {
    const fetchImpl = (async () =>
      new Response("nope", { status: 401 })) as unknown as typeof fetch;
    const client = createSyncClient({
      baseUrl: "https://s",
      token: TOKEN,
      fetchImpl,
    });
    await expect(client.pullPositions(BOOK_KEY)).rejects.toThrow(/HTTP 401/);
  });
});
