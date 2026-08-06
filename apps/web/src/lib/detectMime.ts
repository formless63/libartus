/**
 * Filename → MIME sniffing for the open-file button.
 *
 * Browsers rarely populate `File.type` correctly for MOBI/AZW3/FB2 (and often
 * not CBZ), so extension is the only reliable signal here. The MIME values
 * below are drawn from `@endpaper/engine`'s own public constants so this map
 * can never drift from what `createEngine()` actually dispatches on — this
 * module never touches foliate-js/pdf.js itself, only the engine's contract.
 */

import { PDF_MIME } from "@endpaper/engine";

/** Extensions the open-file button accepts, mapped to the MIME `createEngine()` expects. */
export const EXTENSION_MIME: Readonly<Record<string, string>> = {
  epub: "application/epub+zip",
  cbz: "application/vnd.comicbook+zip",
  mobi: "application/x-mobipocket-ebook",
  azw3: "application/vnd.amazon.mobi8-ebook",
  fb2: "application/x-fictionbook+xml",
  pdf: PDF_MIME,
};

/** `accept` attribute value for the file `<input>`. */
export const FILE_INPUT_ACCEPT = Object.keys(EXTENSION_MIME)
  .map((ext) => `.${ext}`)
  .join(",");

/** Resolve a MIME type from a filename's extension, or `null` if unrecognised. */
export function detectMimeFromFilename(name: string): string | null {
  const dot = name.lastIndexOf(".");
  if (dot === -1 || dot === name.length - 1) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  return EXTENSION_MIME[ext] ?? null;
}
