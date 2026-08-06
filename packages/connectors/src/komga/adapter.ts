/**
 * Komga domain adapter — SPEC §6.6.
 *
 * A thin wrapper over the OpenAPI-generated Komga types (`generated/komga-api.ts`,
 * produced by `pnpm gen:komga` — never hand-edited). It authenticates via HTTP
 * Basic or an `X-API-Key` header, browses libraries → series → books, builds
 * cover URLs, downloads files, streams pages natively, and does two-way
 * page-accurate read progress. Everything below the wire maps onto the common
 * §6.1 model.
 *
 * Pure: the only I/O is the injected `HttpClient`. Credentials (Basic pair or
 * API key) live only in memory on the connector; they are never logged, never
 * persisted here (SPEC §10.2 — connectors store no credentials).
 *
 * Komga specifics worth noting:
 *  - IDs are opaque strings (unlike Kavita's numeric ids).
 *  - List endpoints return a Spring `Page` wrapper — the rows are in `content`.
 *  - The native page endpoint (`/api/v1/books/{id}/pages/{pageNumber}`) is
 *    **1-based**, whereas OPDS-PSE `{pageNumber}` is 0-based (§6.4). The
 *    `PageProvider` this adapter builds hides that: it takes a 0-based index and
 *    adds the +1 offset internally.
 *  - Read progress is embedded in the `BookDto` (`readProgress`), read back via
 *    `GET /books/{id}`; it is written with `PATCH /books/{id}/read-progress`.
 */
import type { HttpClient } from "../index.js";
import type { Acquisition, Catalog, Entry, NavLink } from "../model.js";
import {
  type PageProvider,
  PSE_PAGE_TOKEN,
  pageProviderFromTemplate,
} from "../pse.js";
import type { components } from "./generated/komga-api.js";

type Schemas = components["schemas"];
export type LibraryDto = Schemas["LibraryDto"];
export type SeriesDto = Schemas["SeriesDto"];
export type BookDto = Schemas["BookDto"];
export type PageDto = Schemas["PageDto"];
export type ReadProgressDto = Schemas["ReadProgressDto"];
export type ReadProgressUpdateDto = Schemas["ReadProgressUpdateDto"];
export type PageSeriesDto = Schemas["PageSeriesDto"];
export type PageBookDto = Schemas["PageBookDto"];

/** Thrown when a Komga API call returns a non-2xx response. Carries no creds. */
export class KomgaError extends Error {
  readonly status: number;
  readonly url: string;
  constructor(url: string, status: number) {
    super(`Komga request failed: ${status} ${url}`);
    this.name = "KomgaError";
    this.status = status;
    this.url = url;
  }
}

/**
 * In-memory auth for a Komga session (SPEC §6.6). Either HTTP Basic credentials
 * or an `X-API-Key`. Never persisted; the caller owns its lifetime.
 */
export type KomgaAuth =
  | { basic: { username: string; password: string } }
  | { apiKey: string };

function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${path}`;
}

/** RFC 7617 HTTP Basic header. Base64 of `user:pass` (btoa is present in Node 22+ and browsers). */
function basicHeader(username: string, password: string): string {
  return `Basic ${btoa(`${username}:${password}`)}`;
}

/**
 * A Komga connector bound to one server. Construct with auth (or `setAuth`
 * later), then browse. Holds credentials in memory only.
 */
export class KomgaConnector {
  private auth: KomgaAuth | undefined;

  constructor(
    private readonly http: HttpClient,
    private readonly baseUrl: string,
    auth?: KomgaAuth,
  ) {
    this.auth = auth;
  }

  /** Progress fidelity Komga supports (SPEC §6.1): page-accurate. */
  static readonly progress = "page-accurate" as const;

  /** True once auth has been supplied (Komga has no separate login round-trip). */
  get authenticated(): boolean {
    return this.auth !== undefined;
  }

  /** Sets (or replaces) the in-memory auth context. */
  setAuth(auth: KomgaAuth): void {
    this.auth = auth;
  }

  /** Auth header for API/image/page requests — `X-API-Key` or HTTP Basic. */
  private authHeaders(): Record<string, string> {
    if (!this.auth) throw new Error("KomgaConnector: set auth first");
    if ("apiKey" in this.auth) return { "X-API-Key": this.auth.apiKey };
    return {
      Authorization: basicHeader(
        this.auth.basic.username,
        this.auth.basic.password,
      ),
    };
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const url = joinUrl(this.baseUrl, path);
    const headers: Record<string, string> = { ...this.authHeaders() };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const res = await this.http.fetch(url, init);
    if (!res.ok) throw new KomgaError(url, res.status);
    // 204 No Content (e.g. PATCH read-progress) and empty bodies → void.
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  // ── Browse ──────────────────────────────────────────────────────────

  /** All libraries visible to the authenticated user. */
  libraries(): Promise<LibraryDto[]> {
    return this.request<LibraryDto[]>("GET", "/api/v1/libraries");
  }

  /**
   * Series, optionally filtered to one library. Returns the page's `content`
   * rows (Komga wraps lists in a Spring `Page`).
   */
  async series(
    options: { libraryId?: string; page?: number; size?: number } = {},
  ): Promise<SeriesDto[]> {
    const q = new URLSearchParams();
    if (options.libraryId !== undefined) q.set("library_id", options.libraryId);
    if (options.page !== undefined) q.set("page", String(options.page));
    if (options.size !== undefined) q.set("size", String(options.size));
    const suffix = q.toString() ? `?${q}` : "";
    const page = await this.request<PageSeriesDto>(
      "GET",
      `/api/v1/series${suffix}`,
    );
    return page.content ?? [];
  }

  /** Books within a series (page `content` rows). */
  async books(
    seriesId: string,
    options: { page?: number; size?: number } = {},
  ): Promise<BookDto[]> {
    const q = new URLSearchParams();
    if (options.page !== undefined) q.set("page", String(options.page));
    if (options.size !== undefined) q.set("size", String(options.size));
    const suffix = q.toString() ? `?${q}` : "";
    const page = await this.request<PageBookDto>(
      "GET",
      `/api/v1/series/${encodeURIComponent(seriesId)}/books${suffix}`,
    );
    return page.content ?? [];
  }

  /** A single book (carries its `media`, `metadata`, and `readProgress`). */
  book(bookId: string): Promise<BookDto> {
    return this.request<BookDto>(
      "GET",
      `/api/v1/books/${encodeURIComponent(bookId)}`,
    );
  }

  /** The page manifest for a book (file names, media types, dimensions). */
  bookPages(bookId: string): Promise<PageDto[]> {
    return this.request<PageDto[]>(
      "GET",
      `/api/v1/books/${encodeURIComponent(bookId)}/pages`,
    );
  }

  // ── Covers & files ──────────────────────────────────────────────────

  /**
   * Cover (thumbnail) URL for a series. Komga image endpoints are header-authed
   * (no query-param key like Kavita), so the caller must fetch this through an
   * `HttpClient` that attaches the auth header — see `imageHeaders()`.
   */
  seriesCoverUrl(seriesId: string): string {
    return joinUrl(
      this.baseUrl,
      `/api/v1/series/${encodeURIComponent(seriesId)}/thumbnail`,
    );
  }

  /** Cover (thumbnail) URL for a book. Header-authed (see `seriesCoverUrl`). */
  bookCoverUrl(bookId: string): string {
    return joinUrl(
      this.baseUrl,
      `/api/v1/books/${encodeURIComponent(bookId)}/thumbnail`,
    );
  }

  /**
   * Headers a caller must attach when fetching cover/page URLs directly (Komga
   * authenticates images by header, not query param). Exposed so the UI image
   * cache / engine host can authenticate those out-of-band fetches.
   */
  imageHeaders(): Record<string, string> {
    return this.authHeaders();
  }

  /**
   * Downloads a book's file. Returns the raw `Response` so the caller streams
   * the body to storage — connectors never persist.
   */
  async downloadBook(bookId: string): Promise<Response> {
    const url = joinUrl(
      this.baseUrl,
      `/api/v1/books/${encodeURIComponent(bookId)}/file`,
    );
    const res = await this.http.fetch(url, {
      method: "GET",
      headers: this.authHeaders(),
    });
    if (!res.ok) throw new KomgaError(url, res.status);
    return res;
  }

  // ── Native page streaming (SPEC §6.6) ───────────────────────────────

  /**
   * A `{pageNumber}` page-image template for a book. Komga's native endpoint is
   * **1-based**; this template preserves that, so it is not a drop-in OPDS-PSE
   * (0-based) template — prefer `bookPageProvider`, which normalizes to 0-based.
   */
  bookPageTemplate(bookId: string): string {
    return joinUrl(
      this.baseUrl,
      `/api/v1/books/${encodeURIComponent(bookId)}/pages/${PSE_PAGE_TOKEN}`,
    );
  }

  /**
   * A `PageProvider` (SPEC §6.4/§6.6) that streams a book's pages lazily. Takes
   * a **0-based** page index (like OPDS-PSE) and maps it onto Komga's 1-based
   * native endpoint internally, attaching the auth header to each request. Pass
   * `count` when known (e.g. `book.media.pagesCount`) to avoid an extra fetch.
   */
  async bookPageProvider(
    bookId: string,
    count?: number,
  ): Promise<PageProvider> {
    const total = count ?? (await this.book(bookId)).media.pagesCount ?? 0;
    return pageProviderFromTemplate(
      this.http,
      this.bookPageTemplate(bookId),
      total,
      { headers: this.authHeaders(), indexOffset: 1 },
    );
  }

  // ── Two-way page-accurate progress (SPEC §6.6) ──────────────────────

  /**
   * Current read progress for a book, or `undefined` if unread. Komga embeds it
   * in the `BookDto` rather than a dedicated GET endpoint.
   */
  async getProgress(bookId: string): Promise<ReadProgressDto | undefined> {
    return (await this.book(bookId)).readProgress;
  }

  /** Persists read progress (page-accurate) back to the server. */
  updateProgress(
    bookId: string,
    progress: ReadProgressUpdateDto,
  ): Promise<void> {
    return this.request<void>(
      "PATCH",
      `/api/v1/books/${encodeURIComponent(bookId)}/read-progress`,
      progress,
    );
  }

  /** Clears read progress for a book (marks it unread). */
  deleteProgress(bookId: string): Promise<void> {
    return this.request<void>(
      "DELETE",
      `/api/v1/books/${encodeURIComponent(bookId)}/read-progress`,
    );
  }

  // ── Common-model mapping (SPEC §6.1) ────────────────────────────────

  /** Projects a library onto a navigation link. */
  libraryToNav(library: LibraryDto): NavLink {
    return {
      title: library.name || `Library ${library.id}`,
      href: `komga:library/${library.id}`,
      rel: "subsection",
    };
  }

  /** Projects a series onto a common-model `Entry` (container; no acquisitions). */
  seriesToEntry(series: SeriesDto): Entry {
    const title = series.metadata?.title || series.name || "";
    const entry: Entry = {
      id: `komga:series/${series.id}`,
      title,
      authors: [],
      acquisitions: [],
      coverUrl: this.seriesCoverUrl(series.id),
    };
    if (title) entry.series = title;
    return entry;
  }

  /**
   * Projects a book onto a common-model `Entry` with a `download` acquisition
   * and — when the book has pages — a `stream-pages` acquisition carrying the
   * native page template and count (§6.4). The stream URL template is 1-based
   * (Komga native); consume it via `bookPageProvider`, which normalizes to
   * 0-based, rather than templating the URL directly.
   */
  bookToEntry(book: BookDto): Entry {
    const acquisitions: Acquisition[] = [
      {
        type: "download",
        mime: book.media?.mediaType || "application/octet-stream",
        url: joinUrl(
          this.baseUrl,
          `/api/v1/books/${encodeURIComponent(book.id)}/file`,
        ),
      },
    ];
    const pageCount = book.media?.pagesCount;
    if (typeof pageCount === "number" && pageCount > 0) {
      acquisitions.push({
        type: "stream-pages",
        mime: "",
        url: this.bookPageTemplate(book.id),
        pseCount: pageCount,
      });
    }
    const entry: Entry = {
      id: `komga:book/${book.id}`,
      title: book.metadata?.title || book.name || book.id,
      authors:
        book.metadata?.authors
          ?.map((a) => a.name)
          .filter((n): n is string => Boolean(n)) ?? [],
      acquisitions,
      coverUrl: this.bookCoverUrl(book.id),
    };
    const seriesTitle = book.seriesTitle;
    if (seriesTitle) entry.series = seriesTitle;
    const idx = book.metadata?.numberSort;
    if (typeof idx === "number") entry.seriesIndex = idx;
    return entry;
  }

  /** Builds a common-model `Catalog` of a library's series. */
  async libraryCatalog(libraryId: string): Promise<Catalog> {
    const series = await this.series({ libraryId });
    return {
      entries: series.map((s) => this.seriesToEntry(s)),
      navigation: [],
      pagination: {},
    };
  }
}
