/**
 * Kavita domain adapter — SPEC §6.5.
 *
 * A thin wrapper over the OpenAPI-generated Kavita types (`generated/kavita-api.ts`,
 * produced by `pnpm gen:kavita` — never hand-edited). It authenticates via the
 * plugin endpoint, browses libraries → series → volumes → chapters, builds cover
 * and page-stream URLs, downloads files, and does two-way page-accurate reading
 * progress. Everything below the wire is mapped onto the common §6.1 model.
 *
 * Pure: the only I/O is the injected `HttpClient`. The JWT and API key live only
 * in memory on the session object the caller holds; they are never logged, never
 * persisted here (SPEC §10.2 — connectors store no credentials).
 *
 * Kavita quirk: Swashbuckle tags JSON responses as `text/plain`, so bodies are
 * parsed from text, not via `Response.json()` content-type sniffing.
 */
import type { HttpClient } from "../index.js";
import type { Acquisition, Catalog, Entry, NavLink } from "../model.js";
import type { components } from "./generated/kavita-api.js";

type Schemas = components["schemas"];
export type UserDto = Schemas["UserDto"];
export type LibraryDto = Schemas["LibraryDto"];
export type SeriesDto = Schemas["SeriesDto"];
export type VolumeDto = Schemas["VolumeDto"];
export type ChapterDto = Schemas["ChapterDto"];
export type MangaFileDto = Schemas["MangaFileDto"];
export type ProgressDto = Schemas["ProgressDto"];
export type SeriesFilterV2Dto = Schemas["SeriesFilterV2Dto"];

/** Thrown when a Kavita API call returns a non-2xx response. Carries no creds. */
export class KavitaError extends Error {
  readonly status: number;
  readonly url: string;
  constructor(url: string, status: number) {
    super(`Kavita request failed: ${status} ${url}`);
    this.name = "KavitaError";
    this.status = status;
    this.url = url;
  }
}

/** In-memory auth context for a Kavita session (JWT + apiKey). Never persisted. */
export interface KavitaAuth {
  /** Bearer JWT from `/api/Plugin/authenticate`. */
  token: string;
  /** The user's API key — needed as a query param on image/stream URLs. */
  apiKey: string;
}

const DEFAULT_PLUGIN_NAME = "Endpaper";

function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${path}`;
}

/**
 * A Kavita connector bound to one server. Construct, `authenticate`, then browse.
 * Holds the JWT/apiKey in memory only; the caller owns its lifetime.
 */
export class KavitaConnector {
  private auth: KavitaAuth | undefined;

  constructor(
    private readonly http: HttpClient,
    private readonly baseUrl: string,
  ) {}

  /** Progress fidelity Kavita supports (SPEC §6.1): page-accurate. */
  static readonly progress = "page-accurate" as const;

  /** True once `authenticate` has succeeded. */
  get authenticated(): boolean {
    return this.auth !== undefined;
  }

  private authHeaders(): Record<string, string> {
    if (!this.auth) throw new Error("KavitaConnector: authenticate() first");
    return { Authorization: `Bearer ${this.auth.token}` };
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
    if (!res.ok) throw new KavitaError(url, res.status);
    const text = await res.text();
    // Kavita mislabels JSON as text/plain; parse from text. Empty body → void.
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /**
   * Authenticates via `/api/Plugin/authenticate?apiKey=&pluginName=` → JWT.
   * Stores the JWT + apiKey in memory for subsequent Bearer-authed calls.
   */
  async authenticate(
    apiKey: string,
    pluginName: string = DEFAULT_PLUGIN_NAME,
  ): Promise<UserDto> {
    const url = joinUrl(
      this.baseUrl,
      `/api/Plugin/authenticate?apiKey=${encodeURIComponent(
        apiKey,
      )}&pluginName=${encodeURIComponent(pluginName)}`,
    );
    const res = await this.http.fetch(url, { method: "POST" });
    if (!res.ok) throw new KavitaError(url, res.status);
    const user = JSON.parse(await res.text()) as UserDto;
    if (!user.token) throw new KavitaError(url, res.status);
    // Prefer the apiKey Kavita echoes back; fall back to the one we sent.
    this.auth = { token: user.token, apiKey: user.apiKey ?? apiKey };
    return user;
  }

  /** Sets a previously obtained auth context (e.g. restored by the caller). */
  setAuth(auth: KavitaAuth): void {
    this.auth = auth;
  }

  // ── Browse ──────────────────────────────────────────────────────────

  /** All libraries visible to the authenticated user. */
  libraries(): Promise<LibraryDto[]> {
    return this.request<LibraryDto[]>("GET", "/api/Library/libraries");
  }

  /**
   * Series via `POST /api/Series/v2`. Kavita's v2 filter has no required fields,
   * so an empty filter lists everything; `libraryId` filters the result set.
   */
  async series(
    options: {
      libraryId?: number;
      pageNumber?: number;
      pageSize?: number;
      filter?: SeriesFilterV2Dto;
    } = {},
  ): Promise<SeriesDto[]> {
    const q = new URLSearchParams();
    if (options.pageNumber !== undefined)
      q.set("PageNumber", String(options.pageNumber));
    if (options.pageSize !== undefined)
      q.set("PageSize", String(options.pageSize));
    const suffix = q.toString() ? `?${q}` : "";
    const all = await this.request<SeriesDto[]>(
      "POST",
      `/api/Series/v2${suffix}`,
      options.filter ?? {},
    );
    return options.libraryId === undefined
      ? all
      : all.filter((s) => s.libraryId === options.libraryId);
  }

  /** Volumes for a series. */
  volumes(seriesId: number): Promise<VolumeDto[]> {
    return this.request<VolumeDto[]>(
      "GET",
      `/api/Series/volumes?seriesId=${seriesId}`,
    );
  }

  /** A single volume (with its chapters). */
  volume(volumeId: number): Promise<VolumeDto> {
    return this.request<VolumeDto>(
      "GET",
      `/api/Series/volume?volumeId=${volumeId}`,
    );
  }

  /** A single chapter (with its files). */
  chapter(chapterId: number): Promise<ChapterDto> {
    return this.request<ChapterDto>(
      "GET",
      `/api/Series/chapter?chapterId=${chapterId}`,
    );
  }

  // ── Covers & files ──────────────────────────────────────────────────

  private imageUrl(path: string, idParam: string, id: number): string {
    const key = this.auth?.apiKey ?? "";
    return joinUrl(
      this.baseUrl,
      `${path}?${idParam}=${id}&apiKey=${encodeURIComponent(key)}`,
    );
  }

  /** Cover image URL for a series (apiKey-authed image endpoint). */
  seriesCoverUrl(seriesId: number): string {
    return this.imageUrl("/api/Image/series-cover", "seriesId", seriesId);
  }
  /** Cover image URL for a volume. */
  volumeCoverUrl(volumeId: number): string {
    return this.imageUrl("/api/Image/volume-cover", "volumeId", volumeId);
  }
  /** Cover image URL for a chapter. */
  chapterCoverUrl(chapterId: number): string {
    return this.imageUrl("/api/Image/chapter-cover", "chapterId", chapterId);
  }

  /**
   * Downloads a chapter's file(s). Returns the raw `Response` so the caller
   * streams the body to storage — connectors never persist.
   */
  async downloadChapter(
    chapterId: number,
    correlationId = "",
  ): Promise<Response> {
    const url = joinUrl(
      this.baseUrl,
      `/api/Download/chapter?chapterId=${chapterId}&correlationId=${encodeURIComponent(
        correlationId,
      )}`,
    );
    const res = await this.http.fetch(url, {
      method: "GET",
      headers: this.authHeaders(),
    });
    if (!res.ok) throw new KavitaError(url, res.status);
    return res;
  }

  /**
   * A 0-based `{pageNumber}` page-image template for a chapter (SPEC §6.4 PSE
   * semantics). We surface this as a `stream-pages` acquisition but do not
   * stream pages until M4.
   */
  chapterPageTemplate(chapterId: number): string {
    const key = this.auth?.apiKey ?? "";
    return joinUrl(
      this.baseUrl,
      `/api/Reader/image?chapterId=${chapterId}&page={pageNumber}&apiKey=${encodeURIComponent(
        key,
      )}`,
    );
  }

  // ── Two-way page-accurate progress (SPEC §6.5) ──────────────────────

  /** Current reading progress for a chapter. */
  getProgress(chapterId: number): Promise<ProgressDto> {
    return this.request<ProgressDto>(
      "GET",
      `/api/Reader/get-progress?chapterId=${chapterId}`,
    );
  }

  /** Persists reading progress (page-accurate) back to the server. */
  saveProgress(progress: ProgressDto): Promise<void> {
    return this.request<void>("POST", "/api/Reader/progress", progress);
  }

  // ── Common-model mapping (SPEC §6.1) ────────────────────────────────

  /** Projects a library onto a navigation link. */
  libraryToNav(library: LibraryDto): NavLink {
    return {
      title: library.name ?? `Library ${library.id}`,
      href: `kavita:library/${library.id}`,
      rel: "subsection",
    };
  }

  /** Projects a series onto a common-model `Entry` (container; no acquisitions). */
  seriesToEntry(series: SeriesDto): Entry {
    const entry: Entry = {
      id: `kavita:series/${series.id}`,
      title: series.name ?? "",
      authors: [],
      acquisitions: [],
    };
    if (series.name) entry.series = series.name;
    if (typeof series.id === "number")
      entry.coverUrl = this.seriesCoverUrl(series.id);
    return entry;
  }

  /**
   * Projects a chapter onto a common-model `Entry` with a `download`
   * acquisition and a (typed-only) `stream-pages` acquisition for M4 PSE.
   */
  chapterToEntry(chapter: ChapterDto, seriesName?: string): Entry {
    const id = chapter.id ?? 0;
    const acquisitions: Acquisition[] = [
      {
        type: "download",
        mime: mimeOfChapter(chapter),
        url: joinUrl(this.baseUrl, `/api/Download/chapter?chapterId=${id}`),
      },
    ];
    if (typeof chapter.pages === "number" && chapter.pages > 0) {
      acquisitions.push({
        type: "stream-pages",
        mime: "",
        url: this.chapterPageTemplate(id),
        pseCount: chapter.pages,
      });
    }
    const entry: Entry = {
      id: `kavita:chapter/${id}`,
      title: chapter.titleName || chapter.title || chapter.range || `#${id}`,
      authors: chapter.writers?.map((w) => w.name ?? "").filter(Boolean) ?? [],
      acquisitions,
    };
    if (seriesName) entry.series = seriesName;
    if (typeof chapter.id === "number")
      entry.coverUrl = this.chapterCoverUrl(chapter.id);
    return entry;
  }

  /** Builds a common-model `Catalog` of a library's series. */
  async libraryCatalog(libraryId: number): Promise<Catalog> {
    const series = await this.series({ libraryId });
    return {
      entries: series.map((s) => this.seriesToEntry(s)),
      navigation: [],
      pagination: {},
    };
  }
}

/** Best-effort MIME for a chapter's primary file, from its extension/format. */
function mimeOfChapter(chapter: ChapterDto): string {
  const ext = chapter.files?.[0]?.extension?.toLowerCase().replace(/^\./, "");
  switch (ext) {
    case "epub":
      return "application/epub+zip";
    case "pdf":
      return "application/pdf";
    case "cbz":
      return "application/vnd.comicbook+zip";
    case "cbr":
      return "application/vnd.comicbook-rar";
    case "zip":
      return "application/zip";
    default:
      return "application/octet-stream";
  }
}
