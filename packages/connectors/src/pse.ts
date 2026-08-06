/**
 * OPDS-PSE page streaming + the shared PageProvider abstraction — SPEC §6.4.
 *
 * OPDS-PSE (namespace `http://vaemendis.net/opds-pse/ns`) lets a comic server
 * stream a CBZ/CBR page-by-page instead of shipping the whole archive: an
 * acquisition link carries `pse:count` (total pages) and a URL template with a
 * `{pageNumber}` token that is **0-based** (§6.4). Kavita, Komga and any
 * Komf-compatible server expose this.
 *
 * `PageProvider` is the clean boundary between this package and the reader
 * engine's CBZ host (M4-2): the host renders page N lazily instead of holding a
 * whole Blob. It is a deliberately *structural, framework-free* interface —
 * `{ count, fetchPage(n) }` and nothing more — so the engine can consume a
 * connectors-built provider WITHOUT importing this package (SPEC §2 forbids
 * `engine → connectors`) and this package never imports the engine. TypeScript's
 * structural typing makes a value produced here assignable to an identically
 * shaped interface the engine declares locally; neither side needs the other's
 * type. See the note on `PageProvider` below.
 *
 * Pure: the only I/O is the injected `HttpClient`. Auth material passed via
 * `headers` is opaque — never logged, never persisted (SPEC §10.2).
 */
import type { HttpClient } from "./index.js";
import type { Acquisition } from "./model.js";

/**
 * Lazy page-image source for a streamed comic (SPEC §6.4, M4).
 *
 * Structural by design — the reader engine's CBZ host consumes this shape but
 * must not import `@libartus/connectors` (SPEC §2 boundary: `engine → connectors`
 * is forbidden). The host declares a local interface of the same shape; a
 * `PageProvider` built here is assignable to it with no cross-package import.
 * Keep this interface minimal and dependency-free so that stays true.
 */
export interface PageProvider {
  /** Total number of pages (OPDS-PSE `pse:count`, or a native page count). */
  readonly count: number;
  /**
   * Fetches page `index` as raw image bytes. `index` is **0-based** (§6.4 PSE
   * semantics), regardless of any 1-based offset the underlying server uses.
   * Rejects on a non-2xx response or an out-of-range index.
   */
  fetchPage(index: number): Promise<Uint8Array>;
  /**
   * Last page the server reported as read (OPDS-PSE `pse:lastRead`, v1.2), when
   * advertised. 0-based to match `fetchPage`; absent when the feed omitted it.
   */
  readonly lastRead?: number;
}

/** The OPDS-PSE page-number token substituted per request (§6.4). */
export const PSE_PAGE_TOKEN = "{pageNumber}";

/**
 * Substitutes the `{pageNumber}` token in an OPDS-PSE URL template with a
 * concrete page number. All occurrences are replaced. The caller decides the
 * numbering base (PSE is 0-based; a native endpoint may be 1-based — see
 * `indexOffset` on `pageProviderFromTemplate`).
 */
export function fillPageTemplate(template: string, pageNumber: number): string {
  return template.split(PSE_PAGE_TOKEN).join(String(pageNumber));
}

/** Thrown when a page fetch returns a non-2xx response. Carries no creds. */
export class PageFetchError extends Error {
  readonly status: number;
  readonly url: string;
  constructor(url: string, status: number) {
    super(`Page request failed: ${status} ${url}`);
    this.name = "PageFetchError";
    this.status = status;
    this.url = url;
  }
}

/** Options for building a `PageProvider` over a `{pageNumber}` URL template. */
export interface PageProviderOptions {
  /** Headers to attach to every page request (e.g. an auth header). */
  headers?: Record<string, string>;
  /**
   * Added to the 0-based `fetchPage` index before templating. Default 0 (true
   * OPDS-PSE). Komga's native pages endpoint is 1-based → pass 1 so a
   * `fetchPage(0)` requests the server's page 1.
   */
  indexOffset?: number;
  /** `pse:lastRead` (0-based) to surface on the provider, when known. */
  lastRead?: number;
}

/**
 * Builds a `PageProvider` that fetches each page from a `{pageNumber}` URL
 * template over the injected `HttpClient` (SPEC §6.4). Framework-free; usable
 * for OPDS-PSE feeds and for native page endpoints alike (via `indexOffset`).
 */
export function pageProviderFromTemplate(
  http: HttpClient,
  template: string,
  count: number,
  options: PageProviderOptions = {},
): PageProvider {
  const offset = options.indexOffset ?? 0;
  const headers = options.headers;
  const provider: PageProvider = {
    count,
    async fetchPage(index: number): Promise<Uint8Array> {
      if (!Number.isInteger(index) || index < 0 || index >= count) {
        throw new RangeError(
          `PageProvider.fetchPage: index ${index} out of range [0, ${count})`,
        );
      }
      const url = fillPageTemplate(template, index + offset);
      const res = await http.fetch(url, headers ? { headers } : undefined);
      if (!res.ok) throw new PageFetchError(url, res.status);
      return new Uint8Array(await res.arrayBuffer());
    },
  };
  if (options.lastRead !== undefined) {
    return { ...provider, lastRead: options.lastRead };
  }
  return provider;
}

/**
 * Builds a `PageProvider` from a common-model `stream-pages` acquisition
 * (SPEC §6.1/§6.4) — the OPDS-PSE path. The acquisition's `url` is the 0-based
 * `{pageNumber}` template and `pseCount` is the page count. Throws if the
 * acquisition is not a page-stream or lacks a known count.
 */
export function pageProviderFromAcquisition(
  http: HttpClient,
  acquisition: Acquisition,
  options: PageProviderOptions = {},
): PageProvider {
  if (acquisition.type !== "stream-pages") {
    throw new Error(
      `pageProviderFromAcquisition: expected a 'stream-pages' acquisition, got '${acquisition.type}'`,
    );
  }
  if (acquisition.pseCount === undefined) {
    throw new Error(
      "pageProviderFromAcquisition: acquisition has no pseCount (page count)",
    );
  }
  const merged: PageProviderOptions = { ...options };
  if (merged.lastRead === undefined && acquisition.pseLastRead !== undefined) {
    merged.lastRead = acquisition.pseLastRead;
  }
  return pageProviderFromTemplate(
    http,
    acquisition.url,
    acquisition.pseCount,
    merged,
  );
}
