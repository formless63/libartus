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
import {
  type AddSourceInput,
  type AddSourceResult,
  addSource,
} from "./addSource.js";
import { isPlainHttp } from "./sourceModel.js";
import { SOURCE_PRESETS } from "./sourcePresets.js";
import { sourceQueryKeys, useSources } from "./useSources.js";

/** A source the web client cannot authenticate yet (D1) — no secret stored. */
function sourceNeedsCredentials(source: Source): boolean {
  // Native servers + any non-Gutenberg preset id require the M5 proxy. A plain
  // OPDS row is browsable; we cannot know here if it was 401-gated, so we treat
  // stored OPDS rows as browsable and let browse surface an auth error.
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

  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [allowHttp, setAllowHttp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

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
                    {needsCreds && (
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">
                        needs credentials — available when the sync-server proxy
                        lands (M5)
                      </span>
                    )}
                    <span className="text-xs text-[var(--ep-muted)]">
                      {source.baseUrl}
                    </span>
                    <span className="ml-auto flex gap-2">
                      <button
                        type="button"
                        disabled={needsCreds}
                        onClick={() => onBrowse(source)}
                        title={
                          needsCreds
                            ? "Authenticated browse is available with the M5 proxy"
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
