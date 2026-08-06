/** `createEngine(mime)` — picks the host implementation (SPEC §5.1). */

import { NotImplementedError, UnsupportedFormatError } from "./errors.js";
import {
  FoliateHost,
  type FoliateHostOptions,
} from "./foliate/foliate-host.js";
import { isFoliateMime } from "./foliate/source.js";
import type { EngineHost } from "./types.js";

export type CreateEngineOptions = Omit<FoliateHostOptions, "mime">;

const PDF_MIME = "application/pdf";

/**
 * Build the `EngineHost` for a MIME type. `FoliateHost` covers
 * EPUB/MOBI/AZW3/CBZ/FB2; `PdfHost` (M1-4) covers PDF.
 *
 * @throws {UnsupportedFormatError} for anything neither host claims.
 */
export function createEngine(
  mime: string,
  options: CreateEngineOptions = {},
): EngineHost {
  if (isFoliateMime(mime)) return new FoliateHost({ ...options, mime });
  if (mime === PDF_MIME) throw new NotImplementedError("PdfHost", "M1-4");
  throw new UnsupportedFormatError(mime);
}
