/** Engine-level error taxonomy. Archive-specific failures use `ArchiveError`. */

/** Base class so callers can `catch (e) { if (e instanceof EngineError) … }`. */
export class EngineError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "EngineError";
  }
}

/** An operation was attempted before `open()` completed, or after `close()`. */
export class EngineNotReadyError extends EngineError {
  constructor(operation: string) {
    super(`${operation}: no book is open`);
    this.name = "EngineNotReadyError";
  }
}

/** No host implementation claims this MIME type. */
export class UnsupportedFormatError extends EngineError {
  readonly mime: string;
  constructor(mime: string) {
    super(`unsupported book format: ${mime}`);
    this.name = "UnsupportedFormatError";
    this.mime = mime;
  }
}

/** Why a streamed comic page (SPEC §6.4) was refused. */
export type PageErrorCode = "empty" | "too-large" | "not-an-image";

/**
 * A `PageProvider` handed back bytes the comic host will not render: absent,
 * over the per-page byte cap, or not a recognised raster image. A streamed page
 * is a single image rather than an archive, but the provider is still untrusted
 * input (SPEC §10.1), so these are the single-page analogues of the archive
 * guards.
 */
export class PageError extends EngineError {
  readonly code: PageErrorCode;

  constructor(
    code: PageErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "PageError";
    this.code = code;
  }
}

/** A declared part of the EngineHost surface that a later task fills in. */
export class NotImplementedError extends EngineError {
  constructor(what: string, backlogId: string) {
    super(`${what} is not implemented yet (see BACKLOG ${backlogId})`);
    this.name = "NotImplementedError";
  }
}
