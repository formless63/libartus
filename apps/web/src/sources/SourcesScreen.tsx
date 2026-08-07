/**
 * Sources screen (M2-9, SPEC §8/§6.9/§10.2/§10.3).
 *
 * Add a book source three ways: one-tap presets (Gutenberg works anonymously;
 * Standard Ebooks lands in the D1 "needs credentials" state), or a manual URL
 * that runs connectors auto-detect. The §10.3 plain-HTTP opt-in is an explicit
 * checkbox with a visible warning; without it an `http://` add is refused.
 *
 * Per D1 the web client stores NO secret: a needs-credentials source is saved
 * (row only, `authRef` null) and marked for the M5 sync-server proxy; its browse
 * action is disabled here. Anonymous OPDS sources get a working "Browse" button.
 */

import type { Database, Source } from "@libartus/data";
import { deleteSource } from "@libartus/data";
import { bookQueryKeys } from "@libartus/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { webHttpClient } from "../platform.js";
import { useLastSynced, useSyncNow, useSyncOnFocus } from "../sync/useSync.js";
import {
  type AddSourceInput,
  type AddSourceResult,
  addSource,
} from "./addSource.js";
import {
  connectSourceViaProxy,
  disconnectSourceFromProxy,
  isProxied,
} from "./proxiedSource.js";
import { isPlainHttp } from "./sourceModel.js";
import { SOURCE_PRESETS } from "./sourcePresets.js";
import { clearSyncServerConfig, setSyncServerConfig } from "./syncServer.js";
import { sourceQueryKeys, useSources } from "./useSources.js";
import {
  syncServerQueryKeys,
  useSyncServerConfig,
} from "./useSyncServerConfig.js";

/** A source that needs credentials the web client cannot hold directly (D1). */
function sourceNeedsCredentials(source: Source): boolean {
  // Native servers + any non-Gutenberg preset id require the sync-server proxy.
  // A plain OPDS row is browsable; we cannot know here if it was 401-gated, so
  // we treat stored OPDS rows as browsable and let browse surface an auth error.
  if (source.kind === "kavita" || source.kind === "komga") return true;
  return source.id === "standard-ebooks";
}

export interface SourcesScreenProps {
  readonly db: Database;
  readonly onBack: () => void;
  /** Browse an anonymous source (its OPDS root URL). */
  readonly onBrowse: (source: Source) => void;
}

export function SourcesScreen({ db, onBack, onBrowse }: SourcesScreenProps) {
  const queryClient = useQueryClient();
  const sourcesQuery = useSources(db);
  const sources = sourcesQuery.data ?? [];

  const syncQuery = useSyncServerConfig(db);
  const syncConfig = syncQuery.data;

  // Manual + on-focus sync (M5-4). Enabled only once a sync server is connected.
  const syncNow = useSyncNow(db);
  const lastSynced = useLastSynced(db);
  useSyncOnFocus(syncNow, Boolean(syncConfig));

  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [allowHttp, setAllowHttp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const [syncUrl, setSyncUrl] = useState("");
  const [syncToken, setSyncToken] = useState("");
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  async function handleSaveSync(event: React.FormEvent) {
    event.preventDefault();
    try {
      await setSyncServerConfig(db, { url: syncUrl, token: syncToken });
      setSyncToken("");
      setSyncMessage("Sync server connected. Its device token is stored.");
      await queryClient.invalidateQueries({
        queryKey: syncServerQueryKeys.all,
      });
    } catch (cause) {
      setSyncMessage(
        cause instanceof Error ? cause.message : "Could not save sync server.",
      );
    }
  }

  async function handleClearSync() {
    await clearSyncServerConfig(db);
    setSyncMessage("Sync server disconnected.");
    await queryClient.invalidateQueries({ queryKey: syncServerQueryKeys.all });
  }

  async function handleConnectViaProxy(source: Source) {
    if (isProxied(source)) {
      await disconnectSourceFromProxy(source.id, { db });
    } else {
      await connectSourceViaProxy(source.id, { db });
    }
    await queryClient.invalidateQueries({ queryKey: sourceQueryKeys.all });
  }

  async function runAdd(input: AddSourceInput) {
    setBusy(true);
    setMessage(null);
    try {
      const result: AddSourceResult = await addSource(input, {
        db,
        http: webHttpClient(),
      });
      setMessage(describeResult(result));
      if (result.status === "added" || result.status === "needs-credentials") {
        await queryClient.invalidateQueries({ queryKey: sourceQueryKeys.all });
      }
    } catch (cause) {
      setMessage(
        `Could not add source: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleManualAdd(event: React.FormEvent) {
    event.preventDefault();
    if (!url.trim()) return;
    await runAdd({
      url,
      name: name || undefined,
      allowHttp,
    });
    setUrl("");
    setName("");
    setAllowHttp(false);
  }

  async function handleDelete(id: string) {
    await deleteSource(db, id);
    await queryClient.invalidateQueries({ queryKey: sourceQueryKeys.all });
    await queryClient.invalidateQueries({ queryKey: bookQueryKeys.all });
  }

  const httpWarning = url.trim() !== "" && isPlainHttp(url.trim());

  return (
    <main className="flex h-screen flex-col">
      <header className="flex items-center gap-4 border-b border-[var(--ep-border)] p-3">
        <button
          type="button"
          onClick={onBack}
          className="rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
        >
          ← Library
        </button>
        <h1 className="text-xl font-semibold">Sources</h1>
      </header>

      <div className="min-h-0 flex-1 overflow-auto p-4">
        <section aria-labelledby="sync-h" className="mb-6 max-w-xl">
          <h2 id="sync-h" className="mb-2 font-semibold">
            Sync server
          </h2>
          <p className="mb-2 text-sm text-[var(--ep-muted)]">
            Connect a sync server to browse authenticated sources through its
            proxy. The web client stores only this device token — never a book
            server’s password or API key, which live server-side.
          </p>
          {syncConfig ? (
            <div className="flex flex-col gap-3 rounded border border-[var(--ep-border)] p-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs text-emerald-900">
                  connected
                </span>
                <span className="text-sm">{syncConfig.url}</span>
                <button
                  type="button"
                  onClick={() => syncNow.mutate()}
                  disabled={syncNow.isPending}
                  className="ml-auto rounded border border-[var(--ep-border)] px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)] disabled:opacity-50"
                >
                  {syncNow.isPending ? "Syncing…" : "Sync now"}
                </button>
                <button
                  type="button"
                  onClick={handleClearSync}
                  className="rounded border border-[var(--ep-border)] px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
                >
                  Disconnect
                </button>
              </div>
              <p role="status" className="text-sm text-[var(--ep-muted)]">
                {syncNow.isError
                  ? `Sync failed: ${syncNow.error.message}`
                  : describeLastSynced(lastSynced.data)}
              </p>
            </div>
          ) : (
            <form onSubmit={handleSaveSync} className="flex flex-col gap-3">
              <label className="flex flex-col gap-1 text-sm">
                Sync server URL
                <input
                  type="url"
                  value={syncUrl}
                  onChange={(e) => setSyncUrl(e.target.value)}
                  placeholder="https://sync.example"
                  required
                  className="rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                Device token
                <input
                  type="password"
                  value={syncToken}
                  onChange={(e) => setSyncToken(e.target.value)}
                  placeholder="pnpm --filter @libartus/server mint-token"
                  required
                  className="rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
                />
              </label>
              <button
                type="submit"
                className="self-start rounded border border-[var(--ep-border)] px-4 py-2 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
              >
                Connect
              </button>
            </form>
          )}
          {syncMessage && (
            <p role="status" className="mt-2 text-sm">
              {syncMessage}
            </p>
          )}
        </section>

        <section aria-labelledby="presets-h" className="mb-6">
          <h2 id="presets-h" className="mb-2 font-semibold">
            Quick add
          </h2>
          <div className="flex flex-wrap gap-2">
            {SOURCE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                disabled={busy}
                onClick={() => runAdd(preset.input)}
                className="rounded border border-[var(--ep-border)] px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)] disabled:opacity-50"
              >
                {preset.label}
                {preset.needsCredentials && (
                  <span className="ml-1 text-[var(--ep-muted)]">
                    (needs credentials)
                  </span>
                )}
              </button>
            ))}
          </div>
        </section>

        <section aria-labelledby="add-h" className="mb-6 max-w-xl">
          <h2 id="add-h" className="mb-2 font-semibold">
            Add by URL
          </h2>
          <form onSubmit={handleManualAdd} className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-sm">
              Server or OPDS URL
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://books.example/opds"
                required
                className="rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Name (optional)
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
              />
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={allowHttp}
                onChange={(e) => setAllowHttp(e.target.checked)}
                className="mt-1"
              />
              <span>
                Allow plain HTTP (insecure)
                {httpWarning && (
                  <span
                    role="alert"
                    className="mt-1 block rounded bg-amber-100 px-2 py-1 text-amber-900"
                  >
                    This is a plain-HTTP address. Traffic is unencrypted; only
                    enable this for a server you trust on a private network.
                  </span>
                )}
              </span>
            </label>
            <button
              type="submit"
              disabled={busy}
              className="self-start rounded border border-[var(--ep-border)] px-4 py-2 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)] disabled:opacity-50"
            >
              {busy ? "Detecting…" : "Add source"}
            </button>
          </form>
          {message && (
            <p role="status" className="mt-2 text-sm text-[var(--ep-fg)]">
              {message}
            </p>
          )}
        </section>

        <section aria-labelledby="list-h">
          <h2 id="list-h" className="mb-2 font-semibold">
            Configured sources
          </h2>
          {sources.length === 0 ? (
            <p className="text-[var(--ep-muted)]">No sources yet.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {sources.map((source) => {
                const needsCreds = sourceNeedsCredentials(source);
                const proxied = isProxied(source);
                // A source needing creds is browsable only once it is proxied
                // and a sync server is connected.
                const browseDisabled = needsCreds && !proxied;
                const canConnect = needsCreds && Boolean(syncConfig);
                return (
                  <li
                    key={source.id}
                    className="flex flex-wrap items-center gap-3 rounded border border-[var(--ep-border)] p-3"
                  >
                    <span className="font-medium">{source.name}</span>
                    <span className="rounded bg-[var(--ep-border)] px-2 py-0.5 text-xs uppercase">
                      {source.kind}
                    </span>
                    {source.allowHttp && (
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">
                        plain HTTP
                      </span>
                    )}
                    {proxied && (
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs text-emerald-900">
                        via sync proxy
                      </span>
                    )}
                    {needsCreds && !proxied && (
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">
                        needs credentials — connect it via the sync server
                      </span>
                    )}
                    <span className="text-xs text-[var(--ep-muted)]">
                      {source.baseUrl}
                    </span>
                    <span className="ml-auto flex gap-2">
                      {needsCreds && (
                        <button
                          type="button"
                          disabled={!proxied && !canConnect}
                          onClick={() => handleConnectViaProxy(source)}
                          title={
                            !proxied && !canConnect
                              ? "Connect a sync server first"
                              : undefined
                          }
                          className="rounded border border-[var(--ep-border)] px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)] disabled:opacity-50"
                        >
                          {proxied
                            ? "Disconnect proxy"
                            : "Connect via sync server"}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={browseDisabled}
                        onClick={() => onBrowse(source)}
                        title={
                          browseDisabled
                            ? "Connect this source via the sync server to browse it"
                            : undefined
                        }
                        className="rounded border border-[var(--ep-border)] px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)] disabled:opacity-50"
                      >
                        Browse
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(source.id)}
                        className="rounded border border-[var(--ep-border)] px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
                      >
                        Remove
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}

/** Human-readable "last synced" line for the sync-server status row (M5-4). */
function describeLastSynced(at: number | undefined): string {
  if (at === undefined) return "Not synced yet.";
  return `Last synced ${new Date(at).toLocaleString()}.`;
}

function describeResult(result: AddSourceResult): string {
  switch (result.status) {
    case "added":
      return `Added “${result.source.name}”.`;
    case "needs-credentials":
      return `Added “${result.source.name}”, but it needs credentials — browse is available when the sync-server proxy lands (M5). No secret was stored.`;
    case "blocked-http":
      return "This is a plain-HTTP address. Tick “Allow plain HTTP” to add it.";
    case "not-detected":
      return "Could not detect a book server or OPDS feed at that URL. (Cross-origin browse needs the M5 proxy; in dev only preset hosts are reachable.)";
  }
}
