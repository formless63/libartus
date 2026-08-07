/**
 * Streamed comic pages — SPEC §6.4 (OPDS-PSE / Komga page streaming).
 *
 * The full-download CBZ path hands foliate-js a whole zip; a streamed comic has
 * no zip at all, only a way to fetch page N on demand. This module bridges the
 * two: given a {@link PageProvider}, it builds the same `{entries, loadBlob,
 * getSize}` loader foliate-js's `makeComicBook` consumes, so the render layer
 * is unchanged — it still sees a fixed-layout comic with one section per page —
 * while the bytes for a page are pulled only when that page is loaded.
 *
 * The engine owns the *contract* ({@link PageProvider}), not the transport: a
 * connector's PSE/Komga client structurally satisfies `{count, fetchPage}`
 * without either package depending on the other (dep-cruiser forbids
 * engine → connectors). Everything a provider hands back is untrusted, so each
 * fetched page is size-bounded and sniffed as a plausible raster image before
 * it is wrapped in a `Blob` — a streamed page is a single image, not an
 * archive, but "not an archive" is not "trusted" (SPEC §10.1).
 */

import { PageError } from "../errors.js";
import type { PageProvider } from "../types.js";

/**
 * Default per-page byte cap. A streamed comic page is one image; even a large
 * colour scan compresses to a few MiB, so 64 MiB is generous headroom while
 * still refusing a provider that tries to stream something archive-sized down
 * the single-page path.
 *
 * This cap is a *backstop*. Because a {@link PageProvider} hands back a fully
 * materialised `Uint8Array`, the guarantee that a hostile provider "can't OOM
 * the tab" is upheld at the *fetch* seam — the provider streams the response and
 * aborts the moment a running total crosses its own cap, so the bytes that reach
 * here are already bounded. The check below then re-asserts the bound cheaply as
 * defence in depth. The constant is deliberately duplicated on the connectors
 * side rather than shared: SPEC §2 forbids an `engine → connectors` import, so
 * the guard is structural, not a cross-package dependency.
 */
export const DEFAULT_MAX_PAGE_BYTES = 64 * 1024 * 1024;

/** Tunables for the streamed-page path. */
export interface PageProviderOptions {
  /** Reject a fetched page larger than this many bytes. Default 64 MiB. */
  readonly maxPageBytes?: number;
}

/** The comic-book loader shape foliate-js's `makeComicBook` consumes. */
export interface ComicLoader {
  readonly entries: readonly { readonly filename: string }[];
  loadBlob(name: string): Promise<Blob | null>;
  getSize(name: string): number;
  getComment(): Promise<string | null>;
  /**
   * Validated encoded bytes of page `index` (0-based), reusing the same fetch
   * cache `loadBlob` fills. This is the seam the panelizer reads a streamed page
   * through — the same bytes the renderer sees, size-bounded and sniffed — so a
   * streamed page panelises identically to the same page out of a CBZ.
   */
  pageBytes(index: number): Promise<Uint8Array>;
  /**
   * Stop the read-ahead. After a `loadBlob` fetch settles it kicks off a
   * background prefetch of the following page (see {@link providerComicLoader});
   * once the host is torn down (`FoliateHost.close`) that read-ahead is waste at
   * best and a continuation surviving teardown at worst, so `dispose` latches it
   * off. Idempotent; in-flight fetches are left to settle into the cache.
   */
  dispose(): void;
}

/** A validated page: its bytes and the image MIME type they were sniffed as. */
interface ValidatedPage {
  readonly bytes: Uint8Array;
  readonly type: string;
}

/**
 * Nominal per-section size handed to foliate's progress weighting. A streamed
 * comic weights every page equally (unlike an EPUB, whose sections differ in
 * length), so any positive constant does; the real byte size is unknown until a
 * page is fetched, and progress must be computable before that.
 */
const NOMINAL_PAGE_SIZE = 1;

/**
 * Sniff a plausible raster image type from a byte prefix, or `null`.
 *
 * Magic-number only: enough to refuse a provider that streams HTML, JSON, or a
 * zip down the single-image path, not a full decode. SVG is deliberately absent
 * — it is a script-bearing XML document, not a raster page, and the comic path
 * has no use for one.
 */
export function sniffImageType(bytes: Uint8Array): string | null {
  const b = bytes;
  if (
    b.length >= 8 &&
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47 &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  ) {
    return "image/png";
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    b.length >= 6 &&
    b[0] === 0x47 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x38 &&
    (b[4] === 0x37 || b[4] === 0x39) &&
    b[5] === 0x61
  ) {
    return "image/gif";
  }
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return "image/bmp";
  if (
    b.length >= 12 &&
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  ) {
    return "image/webp";
  }
  // ISO-BMFF (`....ftyp<brand>`): AVIF and the HEIF family.
  if (
    b.length >= 12 &&
    b[4] === 0x66 &&
    b[5] === 0x74 &&
    b[6] === 0x79 &&
    b[7] === 0x70
  ) {
    const brand = String.fromCharCode(
      b[8] ?? 0,
      b[9] ?? 0,
      b[10] ?? 0,
      b[11] ?? 0,
    );
    if (brand === "avif" || brand === "avis") return "image/avif";
    if (
      brand === "heic" ||
      brand === "heix" ||
      brand === "heif" ||
      brand === "mif1" ||
      brand === "msf1"
    ) {
      return "image/heic";
    }
  }
  // JPEG XL: bare codestream, then the ISO-BMFF container signature.
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0x0a) return "image/jxl";
  if (
    b.length >= 12 &&
    b[0] === 0x00 &&
    b[1] === 0x00 &&
    b[2] === 0x00 &&
    b[3] === 0x0c &&
    b[4] === 0x4a &&
    b[5] === 0x58 &&
    b[6] === 0x4c &&
    b[7] === 0x20 &&
    b[8] === 0x0d &&
    b[9] === 0x0a &&
    b[10] === 0x87 &&
    b[11] === 0x0a
  ) {
    return "image/jxl";
  }
  return null;
}

/** Zero-padded page name so lexicographic sort agrees with page order. */
function pageName(index: number, total: number): string {
  const width = Math.max(4, String(Math.max(total - 1, 0)).length);
  return `page-${String(index).padStart(width, "0")}.png`;
}

/**
 * Build the foliate comic-book loader over a {@link PageProvider}.
 *
 * Lazy by construction: nothing is fetched here. `loadBlob(name)` pulls the
 * page it names — validating and caching it — and then kicks off a background
 * prefetch of the following page, so a forward read overlaps the next fetch
 * with rendering the current one. A failed fetch is evicted from the cache so a
 * later read can retry rather than inherit the failure forever.
 *
 * @throws {RangeError} if `provider.count` is not a non-negative integer.
 */
export function providerComicLoader(
  provider: PageProvider,
  options: PageProviderOptions = {},
): ComicLoader {
  const count = provider.count;
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(
      `PageProvider.count must be a non-negative integer, got ${count}`,
    );
  }
  const maxPageBytes = options.maxPageBytes ?? DEFAULT_MAX_PAGE_BYTES;

  const names: string[] = [];
  const indexByName = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    const name = pageName(i, count);
    names.push(name);
    indexByName.set(name, i);
  }

  // Keyed by page index; holds the in-flight or settled validated page so a
  // prefetch and a real load of the same page share one fetch.
  const cache = new Map<number, Promise<ValidatedPage>>();

  const fetchValidated = (index: number): Promise<ValidatedPage> => {
    const existing = cache.get(index);
    if (existing) return existing;
    const pending = (async (): Promise<ValidatedPage> => {
      const bytes = await provider.fetchPage(index);
      if (!(bytes instanceof Uint8Array)) {
        throw new PageError(
          "not-an-image",
          `page ${index}: provider returned ${typeof bytes}, not image bytes`,
        );
      }
      if (bytes.byteLength === 0) {
        throw new PageError(
          "empty",
          `page ${index}: provider returned no bytes`,
        );
      }
      // Backstop: the provider should have aborted an oversized transfer while
      // streaming (never materialising an unbounded body); re-assert the cap
      // here cheaply as defence in depth (SPEC §10.1).
      if (bytes.byteLength > maxPageBytes) {
        throw new PageError(
          "too-large",
          `page ${index}: ${bytes.byteLength} bytes exceeds the ${maxPageBytes}-byte cap`,
        );
      }
      const type = sniffImageType(bytes);
      if (type === null) {
        throw new PageError(
          "not-an-image",
          `page ${index}: bytes are not a recognised raster image`,
        );
      }
      return { bytes, type };
    })();
    // Evict a failed fetch so a subsequent read can retry a transient error
    // instead of replaying the rejection.
    pending.catch(() => {
      if (cache.get(index) === pending) cache.delete(index);
    });
    cache.set(index, pending);
    return pending;
  };

  let disposed = false;

  const prefetch = (index: number): void => {
    if (disposed || index < 0 || index >= count || cache.has(index)) return;
    // Fire-and-forget: the cache holds the promise for a later real load; this
    // handle only needs its rejection swallowed so it is not "unhandled".
    void fetchValidated(index).catch(() => {});
  };

  return {
    entries: names.map((filename) => ({ filename })),
    getSize: () => NOMINAL_PAGE_SIZE,
    getComment: () => Promise.resolve(null),
    dispose(): void {
      disposed = true;
    },
    pageBytes(index: number): Promise<Uint8Array> {
      if (index < 0 || index >= count) {
        return Promise.reject(
          new RangeError(`page ${index} is out of range 0..${count - 1}`),
        );
      }
      return fetchValidated(index).then((page) => page.bytes);
    },
    async loadBlob(name: string): Promise<Blob | null> {
      const index = indexByName.get(name);
      if (index === undefined) return null;
      const { bytes, type } = await fetchValidated(index);
      prefetch(index + 1);
      // Copy into a standalone buffer: `Blob` wants a plain ArrayBuffer part,
      // and the provider's Uint8Array may be a view into a larger buffer.
      const part = bytes.slice().buffer;
      return new Blob([part], { type });
    },
  };
}
