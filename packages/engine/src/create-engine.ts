/** `createEngine(mime)` — picks the host implementation (SPEC §5.1). */

import { UnsupportedFormatError } from "./errors.js";
import {
  FoliateHost,
  type FoliateHostOptions,
} from "./foliate/foliate-host.js";
import { isFoliateMime } from "./foliate/source.js";
import { PdfHost } from "./pdf/pdf-host.js";
import type { EngineHost } from "./types.js";

/**
 * Options common to both hosts. `PdfHost` ignores the archive limits — a PDF
 * is not a zip container in the sense SPEC §10.1 guards against.
 */
export type CreateEngineOptions = Omit<FoliateHostOptions, "mime">;

/** MIME type `PdfHost` claims. */
export const PDF_MIME = "application/pdf";

/**
 * Build the `EngineHost` for a MIME type. `FoliateHost` covers
 * EPUB/MOBI/AZW3/CBZ/FB2; `PdfHost` covers PDF.
 *
 * @throws {UnsupportedFormatError} for anything neither host claims.
 */
export function createEngine(
  mime: string,
  options: CreateEngineOptions = {},
): EngineHost {
  if (isFoliateMime(mime)) return new FoliateHost({ ...options, mime });
  if (mime === PDF_MIME) return new PdfHost(options);
  throw new UnsupportedFormatError(mime);
}
