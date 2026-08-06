/**
 * BookSource normalisation for foliate-js.
 *
 * foliate-js dispatches on `File.name`/`File.type`, so a raw Blob or
 * ArrayBuffer has to be re-wrapped with a filename derived from the MIME type
 * `createEngine()` was given. Every zip-backed source is scanned with the
 * SPEC §10.1 guards *before* it reaches foliate-js's vendored zip.js.
 */

import type { BookSource, RemoteBookSource } from "../types.js";
import { type ArchiveLimits, scanArchive } from "../zip/index.js";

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

function isRemoteSource(source: BookSource): source is RemoteBookSource {
  return typeof source === "object" && source !== null && "url" in source;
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
 * @throws {ArchiveError} when the archive trips a guard.
 */
export async function toFoliateFile(
  source: BookSource,
  mime: string,
  archiveLimits?: Partial<ArchiveLimits>,
): Promise<File> {
  const bytes = await readSourceBytes(source);
  if (looksLikeZip(bytes)) scanArchive(bytes, archiveLimits);

  const existingName = source instanceof File ? source.name : undefined;
  const extension = FOLIATE_MIME_EXTENSIONS[mime] ?? "epub";
  const name = existingName?.includes(".") ? existingName : `book.${extension}`;
  // Re-wrap unconditionally: a caller-supplied File may carry a name/type pair
  // that disagrees with the MIME `createEngine()` was told to honour.
  const bufferSource = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  return new File([bufferSource], name, { type: mime });
}
