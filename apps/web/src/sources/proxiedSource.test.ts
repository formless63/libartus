import type { Database, Source } from "@libartus/data";
import { describe, expect, it, vi } from "vitest";
import {
  connectSourceViaProxy,
  disconnectSourceFromProxy,
  isProxied,
  PROXY_AUTH_REF,
  proxyConfigForSource,
} from "./proxiedSource";

const db = {} as Database;

function komgaSource(over: Partial<Source> = {}): Source {
  return {
    id: "komga-1",
    kind: "komga",
    baseUrl: "https://books.example",
    name: "Home Komga",
    authRef: null,
    allowHttp: false,
    allowRemoteImages: false,
    createdAt: 1,
    ...over,
  };
}

function persistMock() {
  return vi.fn((_db: Database, _source: Source) => Promise.resolve());
}

describe("isProxied", () => {
  it("is true only for the proxy sentinel authRef", () => {
    expect(isProxied({ authRef: PROXY_AUTH_REF })).toBe(true);
    expect(isProxied({ authRef: null })).toBe(false);
    expect(isProxied({ authRef: "something-else" })).toBe(false);
  });
});

describe("connectSourceViaProxy", () => {
  it("flips authRef to the proxy sentinel and stores NO credential", async () => {
    const persist = persistMock();
    const get = vi.fn(async () => komgaSource());
    const result = await connectSourceViaProxy("komga-1", { db, get, persist });

    expect(result.authRef).toBe(PROXY_AUTH_REF);
    const row = persist.mock.calls[0]?.[1] as Source;
    expect(row.authRef).toBe(PROXY_AUTH_REF);
    // The proxy marker is a reference, not a secret: no login material anywhere.
    const serialized = JSON.stringify(row).toLowerCase();
    expect(serialized).not.toContain("password");
    expect(serialized).not.toContain("apikey");
    expect(serialized).not.toContain("bearer");
  });

  it("throws for an unknown source", async () => {
    const get = vi.fn(async () => undefined);
    await expect(
      connectSourceViaProxy("nope", { db, get, persist: persistMock() }),
    ).rejects.toThrow(/unknown source/);
  });
});

describe("disconnectSourceFromProxy", () => {
  it("clears the sentinel back to a direct (no-auth) reference", async () => {
    const persist = persistMock();
    const get = vi.fn(async () => komgaSource({ authRef: PROXY_AUTH_REF }));
    const result = await disconnectSourceFromProxy("komga-1", {
      db,
      get,
      persist,
    });
    expect(result?.authRef).toBeNull();
    const row = persist.mock.calls[0]?.[1] as Source;
    expect(row.authRef).toBeNull();
  });
});

describe("proxyConfigForSource", () => {
  const sync = { url: "https://sync.example", token: "DEVICE-TOKEN" };

  it("builds a ProxyConfig for a proxied source", () => {
    const cfg = proxyConfigForSource(
      {
        id: "komga-1",
        baseUrl: "https://books.example",
        authRef: PROXY_AUTH_REF,
      },
      sync,
    );
    expect(cfg).toEqual({
      syncServerUrl: "https://sync.example",
      sourceId: "komga-1",
      baseUrl: "https://books.example",
      token: "DEVICE-TOKEN",
    });
  });

  it("returns undefined for a non-proxied source", () => {
    expect(
      proxyConfigForSource(
        { id: "x", baseUrl: "https://b", authRef: null },
        sync,
      ),
    ).toBeUndefined();
  });
});
