/**
 * Proxied-source model (M5-5, SPEC §7.3/§10.2, closes D1's web-cred deferral).
 *
 * A source that needs credentials is browsed through the sync-server proxy: the
 * web client marks the local `sources` row "proxied" and thereafter routes its
 * traffic via `createProxyHttpClient`. Marking uses the existing `authRef`
 * column — whose schema meaning is "an opaque *reference*, never the secret
 * itself" (§7.1/§10.2) — set to the {@link PROXY_AUTH_REF} sentinel. No
 * book-server credential is written: the real cred lives server-side in the
 * proxy's `proxy_sources` config (registered out-of-band by the admin), so this
 * client only records *that* the source is proxied, never *how* to authenticate
 * to it.
 *
 * Pure orchestration over injected persist/read collaborators so the decision
 * and the no-secret invariant are unit-tested without a live DB.
 */

import type { Database, Source } from "@libartus/data";
import { getSource, upsertSource } from "@libartus/data";
import type { ProxyConfig } from "../connectors/webHttpClient.js";
import type { SyncServerConfig } from "./syncServer.js";

/**
 * `authRef` sentinel marking a source as served through the sync-server proxy.
 * It is a reference, not a secret (§10.2): it names *the proxy* as the place
 * credentials are resolved, and carries no login material.
 */
export const PROXY_AUTH_REF = "sync-proxy";

/** True when `source` is browsed through the sync-server proxy. */
export function isProxied(source: Pick<Source, "authRef">): boolean {
  return source.authRef === PROXY_AUTH_REF;
}

/** Injectable collaborators (real defaults; overridden in tests). */
export interface ConnectViaProxyDeps {
  readonly db: Database;
  readonly get?: typeof getSource;
  readonly persist?: (db: Database, source: Source) => Promise<void>;
}

/**
 * Mark an existing source proxied. Reads the row, flips `authRef` to the proxy
 * sentinel, and persists it. Never writes a credential — the row keeps every
 * other field and gains only the "resolve creds via the proxy" reference.
 *
 * @throws if the source id is unknown.
 */
export async function connectSourceViaProxy(
  sourceId: string,
  deps: ConnectViaProxyDeps,
): Promise<Source> {
  const get = deps.get ?? getSource;
  const persist = deps.persist ?? upsertSource;
  const existing = await get(deps.db, sourceId);
  if (!existing) {
    throw new Error(`connectSourceViaProxy: unknown source ${sourceId}`);
  }
  const proxied: Source = { ...existing, authRef: PROXY_AUTH_REF };
  await persist(deps.db, proxied);
  return proxied;
}

/** Stop proxying a source (clears the sentinel back to no auth reference). */
export async function disconnectSourceFromProxy(
  sourceId: string,
  deps: ConnectViaProxyDeps,
): Promise<Source | undefined> {
  const get = deps.get ?? getSource;
  const persist = deps.persist ?? upsertSource;
  const existing = await get(deps.db, sourceId);
  if (!existing) return undefined;
  const direct: Source = { ...existing, authRef: null };
  await persist(deps.db, direct);
  return direct;
}

/**
 * Assemble the {@link ProxyConfig} for a proxied source from the source row and
 * the device's sync-server connection. Returns `undefined` when the source is
 * not proxied — the caller then uses the direct/anonymous client.
 */
export function proxyConfigForSource(
  source: Pick<Source, "id" | "baseUrl" | "authRef">,
  sync: SyncServerConfig,
): ProxyConfig | undefined {
  if (!isProxied(source)) return undefined;
  return {
    syncServerUrl: sync.url,
    sourceId: source.id,
    baseUrl: source.baseUrl,
    token: sync.token,
  };
}
