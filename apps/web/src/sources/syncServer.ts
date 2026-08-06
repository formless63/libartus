/**
 * Sync-server connection settings (M5-5, SPEC §7.3/§10.2).
 *
 * Persists the one thing the web client needs to reach the sync server: its
 * base URL and this device's bearer token (minted server-side by
 * `pnpm --filter @libartus/server mint-token`, §7.3). Stored in the `settings`
 * key/value table as a plain JSON value.
 *
 * SECURITY (§10.2, D1): the token here is the SYNC-SERVER device bearer — it
 * authenticates the *device* to the sync server. It is NOT a book-server
 * credential. The book-server password/apiKey lives only server-side, inside
 * the proxy's `proxy_sources` config, and never touches this client. This
 * module therefore stores exactly one secret-bearing value (the device token)
 * and nothing about any book server's login.
 */

import type { Database } from "@libartus/data";
import { deleteSetting, getSetting, setSetting } from "@libartus/data";

/** `settings` key under which the sync-server config is stored. */
export const SYNC_SERVER_SETTING_KEY = "sync-server";

/** The persisted sync-server connection (§7.3). */
export interface SyncServerConfig {
  /** Base URL of the sync server, no trailing slash (e.g. `https://sync.example`). */
  readonly url: string;
  /** This device's sync-server bearer token. NOT a book-server credential. */
  readonly token: string;
}

/** Narrow an unknown persisted value to a well-formed {@link SyncServerConfig}. */
export function isSyncServerConfig(value: unknown): value is SyncServerConfig {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.url === "string" &&
    v.url.trim() !== "" &&
    typeof v.token === "string" &&
    v.token.trim() !== ""
  );
}

/** Read the sync-server config, or `undefined` when unset/malformed. */
export async function getSyncServerConfig(
  db: Database,
): Promise<SyncServerConfig | undefined> {
  const value = await getSetting(db, SYNC_SERVER_SETTING_KEY);
  return isSyncServerConfig(value) ? value : undefined;
}

/**
 * Persist the sync-server config. Trims the URL's trailing slash so proxy URL
 * assembly is consistent (§7.3). Throws on an empty URL or token so a bad
 * config never lands in the DB.
 */
export async function setSyncServerConfig(
  db: Database,
  config: SyncServerConfig,
): Promise<void> {
  const url = config.url.trim().replace(/\/+$/, "");
  const token = config.token.trim();
  if (!url || !token) {
    throw new Error("sync-server config needs both a URL and a device token");
  }
  await setSetting(db, SYNC_SERVER_SETTING_KEY, { url, token });
}

/** Forget the sync-server connection (removes the device token from the DB). */
export async function clearSyncServerConfig(db: Database): Promise<void> {
  await deleteSetting(db, SYNC_SERVER_SETTING_KEY);
}
