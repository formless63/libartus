/**
 * Komga native browse + PSE comic streaming (M4-5, SPEC §6.6/§6.4/§8).
 *
 * Browses a Komga source through the sync-server proxy (libraries → series →
 * books) via the connectors `KomgaConnector`, and opens a comic by *streaming*
 * its pages — no full download. A book's `stream-pages` acquisition (§6.4)
 * becomes a lazy `PageProvider` that the engine's comic host pulls page-by-page;
 * panel mode (M4-4b) then works on the streamed pages.
 *
 * All book traffic rides the injected `HttpClient` built from the source's
 * {@link ProxyConfig}, so the §2 connectors boundary holds and no book
 * credential is on this client (§10.2).
 */

import type { Entry, HttpClient } from "@libartus/connectors";
import type { Source } from "@libartus/data";
import type { BookSource } from "@libartus/engine";
import { CoverImage, WebCoverCache } from "@libartus/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  createProxyHttpClient,
  type ProxyConfig,
} from "../connectors/webHttpClient.js";
import { entryToLibraryItem } from "./entry.js";
import {
  createKomgaConnector,
  komgaBookId,
  komgaBookProvider,
  resolveKomgaCatalog,
  streamAcquisition,
} from "./komga.js";

/** MIME the reader dispatches a streamed comic on — routes to the CBZ host. */
const COMIC_MIME = "application/vnd.comicbook+zip";

export interface KomgaBrowseScreenProps {
  readonly source: Source;
  /** The source's sync-server proxy config (browse requires it, §7.3). */
  readonly proxy: ProxyConfig;
  readonly onBack: () => void;
  /** Open a streamed comic in the reader (SPEC §6.4). */
  readonly onReadStream: (
    book: BookSource,
    mime: string,
    title: string,
  ) => void;
}

/** A cover cache instance, or undefined where Cache Storage is unavailable. */
function useCoverCache(): WebCoverCache | undefined {
  return useMemo(() => {
    if (typeof caches === "undefined") return undefined;
    try {
      return new WebCoverCache();
    } catch {
      return undefined;
    }
  }, []);
}

export function KomgaBrowseScreen({
  source,
  proxy,
  onBack,
  onReadStream,
}: KomgaBrowseScreenProps) {
  const connector = useMemo(() => createKomgaConnector(proxy), [proxy]);
  const http = useMemo(() => createProxyHttpClient(proxy), [proxy]);
  const coverCache = useCoverCache();

  // Browse position: `undefined` = library root; else a `komga:*` href.
  const [href, setHref] = useState<string | undefined>(undefined);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const catalogQuery = useQuery({
    queryKey: ["komga-catalog", proxy.sourceId, href ?? "root"],
    queryFn: () => resolveKomgaCatalog(connector, href),
  });
  const catalog = catalogQuery.data;

  async function handleReadStream(entry: Entry) {
    const bookId = komgaBookId(entry);
    const stream = streamAcquisition(entry);
    if (!bookId || !stream) return;
    setOpening(entry.id);
    setError(null);
    try {
      const provider = await komgaBookProvider(
        connector,
        bookId,
        stream.pseCount,
      );
      onReadStream(provider, COMIC_MIME, entry.title);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setOpening(null);
    }
  }

  return (
    <main className="flex h-screen flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b border-[var(--ep-border)] p-3">
        <button
          type="button"
          onClick={onBack}
          className="rounded border border-[var(--ep-border)] px-2 py-1 focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
        >
          ← Sources
        </button>
        <h1 className="text-lg font-semibold">{source.name}</h1>
        {href !== undefined && (
          <button
            type="button"
            onClick={() => setHref(undefined)}
            className="rounded border border-[var(--ep-border)] px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
          >
            Libraries
          </button>
        )}
        <span className="ml-auto rounded bg-[var(--ep-border)] px-2 py-0.5 text-xs uppercase">
          via sync proxy
        </span>
      </header>

      <div className="min-h-0 flex-1 overflow-auto p-4">
        {catalogQuery.isLoading && <p role="status">Loading…</p>}
        {catalogQuery.isError && (
          <p role="alert" className="text-red-600">
            Could not reach Komga through the sync proxy:{" "}
            {catalogQuery.error instanceof Error
              ? catalogQuery.error.message
              : "unknown error"}
            .
          </p>
        )}
        {error && (
          <p role="alert" className="mb-3 text-red-600">
            Could not open the comic: {error}
          </p>
        )}

        {catalog && catalog.navigation.length > 0 && (
          <nav aria-label="Libraries" className="mb-4 flex flex-wrap gap-2">
            {catalog.navigation.map((link) => (
              <button
                key={link.href}
                type="button"
                onClick={() => setHref(link.href)}
                className="rounded border border-[var(--ep-border)] px-3 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
              >
                {link.title}
              </button>
            ))}
          </nav>
        )}

        {catalog && catalog.entries.length > 0 && (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-4">
            {catalog.entries.map((entry) => (
              <KomgaEntryCard
                key={entry.id}
                entry={entry}
                http={http}
                coverCache={coverCache}
                opening={opening === entry.id}
                onOpenSeries={() => setHref(entry.id)}
                onReadStream={() => handleReadStream(entry)}
              />
            ))}
          </ul>
        )}

        {catalog &&
          catalog.entries.length === 0 &&
          catalog.navigation.length === 0 && (
            <p className="text-[var(--ep-muted)]">Nothing here.</p>
          )}
      </div>
    </main>
  );
}

interface KomgaEntryCardProps {
  readonly entry: Entry;
  readonly http: HttpClient;
  readonly coverCache: WebCoverCache | undefined;
  readonly opening: boolean;
  readonly onOpenSeries: () => void;
  readonly onReadStream: () => void;
}

function KomgaEntryCard({
  entry,
  http,
  coverCache,
  opening,
  onOpenSeries,
  onReadStream,
}: KomgaEntryCardProps) {
  const item = { ...entryToLibraryItem(entry), id: entry.id };
  const isSeries = entry.id.startsWith("komga:series/");
  const stream = streamAcquisition(entry);
  usePrimeCover(coverCache, http, entry);

  return (
    <li className="flex flex-col gap-2 rounded border border-[var(--ep-border)] p-2">
      <span className="aspect-[2/3] w-full overflow-hidden rounded border border-[var(--ep-border)]">
        <CoverImage item={item} cache={coverCache} />
      </span>
      <span className="truncate text-sm font-medium" title={entry.title}>
        {entry.title}
      </span>
      {isSeries ? (
        <button
          type="button"
          onClick={onOpenSeries}
          className="rounded border border-[var(--ep-border)] px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
        >
          Open series
        </button>
      ) : stream ? (
        <button
          type="button"
          disabled={opening}
          onClick={onReadStream}
          className="rounded border border-[var(--ep-accent)] px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)] disabled:opacity-50"
        >
          {opening ? "Opening…" : "Read (stream)"}
        </button>
      ) : (
        <span className="text-xs text-[var(--ep-muted)]">
          No streamable pages
        </span>
      )}
    </li>
  );
}

/** Prime the cover cache for an entry via the proxied client, keyed by id. */
function usePrimeCover(
  cache: WebCoverCache | undefined,
  http: HttpClient,
  entry: Entry,
): void {
  const coverUrl = entry.coverUrl;
  useMemo(() => {
    if (!cache || !coverUrl) return;
    void cache
      .fetchAndCache(entry.id, async () => {
        const res = await http.fetch(coverUrl);
        if (!res.ok) throw new Error(`cover ${res.status}`);
        return await res.blob();
      })
      .catch(() => {
        // Non-fatal; placeholder remains.
      });
  }, [cache, http, coverUrl, entry.id]);
}
