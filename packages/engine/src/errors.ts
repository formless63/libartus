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

/** A declared part of the EngineHost surface that a later task fills in. */
export class NotImplementedError extends EngineError {
  constructor(what: string, backlogId: string) {
    super(`${what} is not implemented yet (see BACKLOG ${backlogId})`);
    this.name = "NotImplementedError";
  }
}
