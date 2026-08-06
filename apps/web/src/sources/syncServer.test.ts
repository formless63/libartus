import type { Database } from "@libartus/data";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A tiny in-memory settings store standing in for the `@libartus/data`
// key/value repository, so the module is tested for its behaviour (validation,
// trimming, the no-book-cred invariant) without a live DB.
const store = new Map<string, unknown>();
vi.mock("@libartus/data", () => ({
  getSetting: async (_db: Database, key: string) => store.get(key),
  setSetting: async (_db: Database, key: string, value: unknown) => {
    store.set(key, value);
  },
  deleteSetting: async (_db: Database, key: string) => {
    store.delete(key);
  },
}));

const {
  SYNC_SERVER_SETTING_KEY,
  clearSyncServerConfig,
  getSyncServerConfig,
  isSyncServerConfig,
  setSyncServerConfig,
} = await import("./syncServer");

const db = {} as Database;

beforeEach(() => store.clear());

describe("isSyncServerConfig", () => {
  it("accepts a well-formed config and rejects malformed ones", () => {
    expect(isSyncServerConfig({ url: "https://s", token: "t" })).toBe(true);
    expect(isSyncServerConfig({ url: "", token: "t" })).toBe(false);
    expect(isSyncServerConfig({ url: "https://s" })).toBe(false);
    expect(isSyncServerConfig(null)).toBe(false);
    expect(isSyncServerConfig("nope")).toBe(false);
  });
});

describe("set/get/clear sync-server config", () => {
  it("persists a trimmed config and reads it back", async () => {
    await setSyncServerConfig(db, {
      url: "https://sync.example/",
      token: "  DEVICE-TOKEN  ",
    });
    const cfg = await getSyncServerConfig(db);
    expect(cfg).toEqual({ url: "https://sync.example", token: "DEVICE-TOKEN" });
  });

  it("refuses an empty url or token", async () => {
    await expect(
      setSyncServerConfig(db, { url: "", token: "t" }),
    ).rejects.toThrow();
    await expect(
      setSyncServerConfig(db, { url: "https://s", token: "  " }),
    ).rejects.toThrow();
  });

  it("returns undefined when unset or malformed", async () => {
    expect(await getSyncServerConfig(db)).toBeUndefined();
    store.set(SYNC_SERVER_SETTING_KEY, { url: "https://s" }); // malformed
    expect(await getSyncServerConfig(db)).toBeUndefined();
  });

  it("clear removes the stored device token entirely", async () => {
    await setSyncServerConfig(db, { url: "https://s", token: "t" });
    await clearSyncServerConfig(db);
    expect(await getSyncServerConfig(db)).toBeUndefined();
    expect(store.has(SYNC_SERVER_SETTING_KEY)).toBe(false);
  });

  it("stores only the sync-server token — never a book-server credential", async () => {
    await setSyncServerConfig(db, {
      url: "https://sync.example",
      token: "DEVICE-TOKEN",
    });
    const persisted = JSON.stringify(store.get(SYNC_SERVER_SETTING_KEY));
    // The stored value has exactly url + token; no password/apiKey field exists.
    expect(persisted).toContain("DEVICE-TOKEN");
    expect(persisted.toLowerCase()).not.toContain("password");
    expect(persisted.toLowerCase()).not.toContain("apikey");
  });
});
