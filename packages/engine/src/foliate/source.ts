/**
 * BookSource normalisation for foliate-js.
 *
 * foliate-js dispatches on `File.name`/`File.type`, so a raw Blob or
 * ArrayBuffer has to be re-wrapped with a filename derived from the MIME type
 * `createEngine()` was given. Every zip-backed source is inflated through the
 * SPEC §10.1 guards and re-encoded *before* it reaches foliate-js's vendored
 * zip.js.
 */

import { EngineError } from "../errors.js";
import type { BookSource, PageProvider, RemoteBookSource } from "../types.js";
import {
  type ArchiveLimits,
  openArchive,
  repackArchive,
} from "../zip/index.js";

/** MIME types `FoliateHost` claims (SPEC §5.1). */
export const FOLIATE_MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  "application/epub+zip": "epub",
  "application/vnd.comicbook+zip": "cbz",
  "application/x-cbz": "cbz",
  "application/x-cbr": "cbz",
  "application/vnd.comicbook-rar": "cbz",
  "application/x-fictionbook+xml": "fb2",
  "application/x-zip-compressed-fb2": "fbz",
  "application/x-mobipocket-ebook": "mobi",
  "application/vnd.amazon.ebook": "azw3",
  "application/vnd.amazon.mobi8-ebook": "azw3",
};

/** True when `mime` is handled by `FoliateHost`. */
export function isFoliateMime(mime: string): boolean {
  return Object.hasOwn(FOLIATE_MIME_EXTENSIONS, mime);
}

/** True when `mime` is a comic archive (CBZ/CBR) — the panelizer's input. */
export function isComicMime(mime: string): boolean {
  return FOLIATE_MIME_EXTENSIONS[mime] === "cbz";
}

function isRemoteSource(source: BookSource): source is RemoteBookSource {
  return typeof source === "object" && source !== null && "url" in source;
}

/**
 * True when `source` is a {@link PageProvider} — a streamed comic (SPEC §6.4)
 * rather than a downloadable file. Structural, so a connector's client matches
 * without depending on the engine's type.
 */
export function isPageProvider(source: BookSource): source is PageProvider {
  return (
    typeof source === "object" &&
    source !== null &&
    "fetchPage" in source &&
    typeof (source as PageProvider).fetchPage === "function" &&
    typeof (source as PageProvider).count === "number"
  );
}

/** Local zip signature (`PK\x03\x04`) — the same probe foliate-js uses. */
export function looksLikeZip(bytes: Uint8Array): boolean {
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

/** Read any {@link BookSource} into bytes. Remote sources are fetched whole. */
export async function readSourceBytes(source: BookSource): Promise<Uint8Array> {
  if (source instanceof Uint8Array) return source;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  if (isPageProvider(source)) {
    // A streamed comic has no single byte stream to read; it is opened through
    // the comic host's page-provider path, not this one.
    throw new EngineError(
      "a PageProvider is a streamed comic (SPEC §6.4); open it with the " +
        "comic host's streamed-page path, not as file bytes",
    );
  }
  if (isRemoteSource(source)) {
    // Range-streamed reads are M4 (PSE/Komga); M1 downloads the whole file.
    const fetcher = source.httpClient ?? ((input: string) => fetch(input));
    const response = await fetcher(source.url);
    if (!response.ok) {
      throw new Error(
        `failed to fetch book: ${response.status} ${response.statusText}`,
      );
    }
    return new Uint8Array(await response.arrayBuffer());
  }
  return new Uint8Array(await source.arrayBuffer());
}

/**
 * Turn a {@link BookSource} into a `File` foliate-js can dispatch on, after
 * running the §10.1 archive guards over any zip-backed source.
 *
 * A zip is not merely *checked* here, it is **replaced**. Checking the central
 * directory bounds only what the archive admits to; the bytes still reach
 * foliate-js's vendored zip.js, which inflates them later with no cap of its
 * own, so an archive under-reporting its uncompressed sizes would sail past the
 * §10.1 limits on the one path that actually decompresses. Instead the archive
 * is inflated through {@link openArchive} — which counts real output bytes and
 * refuses implausible ratios — and re-encoded stored by {@link repackArchive},
 * so what zip.js receives has nothing left to inflate.
 *
 * @throws {ArchiveError} when the archive trips a guard.
 */
export async function toFoliateFile(
  source: BookSource,
  mime: string,
  archiveLimits?: Partial<ArchiveLimits>,
): Promise<File> {
  const bytes = await readSourceBytes(source);
  const existingName = source instanceof File ? source.name : undefined;
  const extension = FOLIATE_MIME_EXTENSIONS[mime] ?? "epub";
  const name = existingName?.includes(".") ? existingName : `book.${extension}`;

  // Re-wrap unconditionally: a caller-supplied File may carry a name/type pair
  // that disagrees with the MIME `createEngine()` was told to honour.
  if (looksLikeZip(bytes)) {
    // Already a standalone buffer of exactly the right length.
    const repacked = repackArchive(openArchive(bytes, archiveLimits));
    return new File([repacked.buffer], name, { type: mime });
  }
  const bufferSource = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  return new File([bufferSource], name, { type: mime });
}
