/**
 * Browse/search + download screen (M2-10, SPEC §8/§6.1).
 *
 * Drives a connectors `Catalog` for an anonymous OPDS source through TanStack
 * Query (`useCatalog`): navigation links page the feed, an optional search box
 * queries it, entries render as cover cells (covers via the M2-7 cover cache),
 * and each downloadable acquisition streams into the library (`downloadBook`)
 * with a live progress bar. A downloaded book appears in the library (M2-8) and
 * opens in the reader (`createEngine`) — the M2 end-to-end target.
 *
 * All book-server traffic goes through the injected web `HttpClient` (the §2
 * connectors boundary); cross-origin browse works in dev via the Vite proxy and
 * in production via the M5 sync-server proxy.
 */

import type { Acquisition, Entry, HttpClient } from "@libartus/connectors";
import type { Database, Source } from "@libartus/data";
import {
  bookQueryKeys,
  CoverImage,
  type LibraryItem,
  WebCoverCache,
} from "@libartus/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { webFileStore, webHttpClient } from "../platform.js";
import { storedFilesQueryKeys } from "../storage/useStoredFiles.js";
import { downloadBook } from "./downloadBook.js";
import { downloadableAcquisitions, entryToLibraryItem } from "./entry.js";
import { buildSearchUrl } from "./searchUrl.js";
import { useCatalog } from "./useCatalog.js";

/** Per-entry download UI state. */
type DownloadState =
  | { readonly kind: "idle" }
  | {
      readonly kind: "downloading";
      readonly done: number;
      readonly total?: number;
    }
  | { readonly kind: "done"; readonly bookId: string }
  | { readonly kind: "error"; readonly message: string };

export interface BrowseScreenProps {
  readonly db: Database;
  readonly source: Source;
  readonly onBack: () => void;
  /** Open a just-downloaded book in the reader. */
  readonly onReadBook: (bookId: string) => void;
  /**
   * HTTP client for this source's traffic. Defaults to the direct/dev client;
   * a proxied source (M5-5) passes a `createProxyHttpClient` instance so its
   * authenticated feed is fetched through the sync server (§7.3), the web client
   * still holding no book credential (§10.2).
   */
  readonly http?: HttpClient;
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

export function BrowseScreen({
  db,
  source,
  onBack,
  onReadBook,
  http: httpProp,
}: BrowseScreenProps) {
  const http = httpProp ?? webHttpClient();
  const store = webFileStore();
  const coverCache = useCoverCache();
  const queryClient = useQueryClient();

  const [url, setUrl] = useState(source.baseUrl);
  const [searchInput, setSearchInput] = useState("");
  const [downloads, setDownloads] = useState<Record<string, DownloadState>>({});

  const catalogQuery = useCatalog(http, url);
  const catalog = catalogQuery.data;

  // Gutenberg has its own search feed; other presets store as `opds`.
  const searchKind = source.id === "gutenberg" ? "gutenberg" : source.kind;
  const canSearch =
    searchKind === "gutenberg" ||
    Boolean(catalog?.searchUrl?.includes("{searchTerms}"));

  function handleSearch(event: React.FormEvent) {
    event.preventDefault();
    const next = buildSearchUrl(
      { kind: searchKind, catalogSearchUrl: catalog?.searchUrl },
      searchInput,
    );
    if (next) setUrl(next);
  }

  async function handleDownload(entry: Entry, acquisition: Acquisition) {
    setDownloads((d) => ({
      ...d,
      [entry.id]: { kind: "downloading", done: 0 },
    }));
    try {
      const { bookId } = await downloadBook(
        { source: { id: source.id }, entry, acquisition },
        {
          db,
          http,
          store,
          onProgress: (p) =>
            setDownloads((d) => ({
              ...d,
              [entry.id]: { kind: "downloading", done: p.done, total: p.total },
            })),
        },
      );
      setDownloads((d) => ({ ...d, [entry.id]: { kind: "done", bookId } }));
      await queryClient.invalidateQueries({ queryKey: bookQueryKeys.all });
      await queryClient.invalidateQueries({
        queryKey: storedFilesQueryKeys.all,
      });
    } catch (cause) {
      setDownloads((d) => ({
        ...d,
        [entry.id]: {
          kind: "error",
          message: cause instanceof Error ? cause.message : String(cause),
        },
      }));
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
          ← Back
        </button>
        <h1 className="text-lg font-semibold">{source.name}</h1>
        {url !== source.baseUrl && (
          <button
            type="button"
            onClick={() => setUrl(source.baseUrl)}
            className="rounded border border-[var(--ep-border)] px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
          >
            Home feed
          </button>
        )}
        {canSearch && (
          <form onSubmit={handleSearch} className="ml-auto flex gap-2">
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search…"
              aria-label="Search this source"
              className="rounded border border-[var(--ep-border)] px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
            />
            <button
              type="submit"
              className="rounded border border-[var(--ep-border)] px-3 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
            >
              Search
            </button>
          </form>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-auto p-4">
        {catalogQuery.isLoading && <p role="status">Loading feed…</p>}
        {catalogQuery.isError && (
          <p role="alert" className="text-red-600">
            Could not load this feed:{" "}
            {catalogQuery.error instanceof Error
              ? catalogQuery.error.message
              : "unknown error"}
            . Cross-origin browse needs the dev Vite proxy or the M5 sync-server
            proxy.
          </p>
        )}

        {catalog && catalog.navigation.length > 0 && (
          <nav
            aria-label="Catalog sections"
            className="mb-4 flex flex-wrap gap-2"
          >
            {catalog.navigation.map((link) => (
              <button
                key={link.href}
                type="button"
                onClick={() => setUrl(link.href)}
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
              <EntryCard
                key={entry.id}
                entry={entry}
                item={entryToLibraryItem(entry)}
                state={downloads[entry.id] ?? { kind: "idle" }}
                coverCache={coverCache}
                http={http}
                onDownload={handleDownload}
                onRead={onReadBook}
              />
            ))}
          </ul>
        )}

        {catalog &&
          catalog.entries.length === 0 &&
          catalog.navigation.length === 0 && (
            <p className="text-[var(--ep-muted)]">Nothing here.</p>
          )}

        {catalog?.pagination.next && (
          <div className="mt-4">
            <button
              type="button"
              onClick={() => setUrl(catalog.pagination.next as string)}
              className="rounded border border-[var(--ep-border)] px-4 py-2 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
            >
              Next page →
            </button>
          </div>
        )}
      </div>
    </main>
  );
}

interface EntryCardProps {
  readonly entry: Entry;
  readonly item: LibraryItem;
  readonly state: DownloadState;
  readonly coverCache: WebCoverCache | undefined;
  readonly http: HttpClient;
  readonly onDownload: (entry: Entry, acquisition: Acquisition) => void;
  readonly onRead: (bookId: string) => void;
}

function EntryCard({
  entry,
  item,
  state,
  coverCache,
  http,
  onDownload,
  onRead,
}: EntryCardProps) {
  const acquisitions = downloadableAcquisitions(entry);

  // Prime the cover cache from the source URL (via the dev-proxied HttpClient),
  // keyed by entry id, so covers are never re-hotlinked (SPEC §8).
  const coverItem: LibraryItem = { ...item, id: entry.id };
  usePrimeCover(coverCache, http, entry);

  return (
    <li className="flex flex-col gap-2 rounded border border-[var(--ep-border)] p-2">
      <span className="aspect-[2/3] w-full overflow-hidden rounded border border-[var(--ep-border)]">
        <CoverImage item={coverItem} cache={coverCache} />
      </span>
      <span className="truncate text-sm font-medium" title={entry.title}>
        {entry.title}
      </span>
      {entry.authors.length > 0 && (
        <span className="truncate text-xs text-[var(--ep-muted)]">
          {entry.authors.join(", ")}
        </span>
      )}

      {acquisitions.length === 0 ? (
        <span className="text-xs text-[var(--ep-muted)]">
          No downloadable format
        </span>
      ) : state.kind === "done" ? (
        <button
          type="button"
          onClick={() => onRead(state.bookId)}
          className="rounded border border-[var(--ep-accent)] px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
        >
          Read now
        </button>
      ) : state.kind === "downloading" ? (
        <span className="text-xs" role="status">
          Downloading… {formatProgress(state.done, state.total)}
        </span>
      ) : (
        <span className="flex flex-col gap-1">
          {acquisitions.map((acq) => (
            <button
              key={acq.url}
              type="button"
              onClick={() => onDownload(entry, acq)}
              className="rounded border border-[var(--ep-border)] px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ep-accent)]"
            >
              Download {shortMime(acq.mime)}
            </button>
          ))}
          {state.kind === "error" && (
            <span role="alert" className="text-xs text-red-600">
              {state.message}
            </span>
          )}
        </span>
      )}
    </li>
  );
}

function formatProgress(done: number, total?: number): string {
  if (total && total > 0) return `${Math.round((done / total) * 100)}%`;
  return `${Math.round(done / 1024)} KB`;
}

function shortMime(mime: string): string {
  if (mime.includes("epub")) return "EPUB";
  if (mime.includes("pdf")) return "PDF";
  if (mime.includes("comicbook") || mime.includes("cbz")) return "CBZ";
  if (mime.includes("mobi")) return "MOBI";
  return mime.split("/").pop() ?? "file";
}

/**
 * Fetch + cache an entry's cover once (via the dev-proxied HttpClient), keyed by
 * entry id, so the shared `CoverImage`/cache path shows it. A miss/blocked cover
 * simply leaves the placeholder.
 */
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
        // Cover failures are non-fatal; the placeholder remains.
      });
  }, [cache, http, coverUrl, entry.id]);
}
