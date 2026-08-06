/** Thrown when input cannot be parsed as an OPDS 1.2 (Atom) feed at all — malformed XML or missing root <feed>. */
export class OpdsParseError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "OpdsParseError";
  }
}

/** Thrown when fetching an OPDS feed over HttpClient returns a non-2xx response. Never carries request credentials. */
export class OpdsHttpError extends Error {
  readonly status: number;
  readonly url: string;

  constructor(url: string, status: number) {
    super(`OPDS feed request failed: ${status} ${url}`);
    this.name = "OpdsHttpError";
    this.status = status;
    this.url = url;
  }
}
