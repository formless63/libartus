/**
 * Archive guards — SPEC §10.1 / §5.2.
 *
 * Book content is untrusted input. Every archive path in the engine goes
 * through these checks: zip-slip rejection, decompressed-size cap, entry-count
 * cap. M1-2 formalises the full sandbox story; these limits are already
 * normative and must not be relaxed for convenience.
 */

/** Why an archive was rejected. */
export type ArchiveErrorCode =
  | "zip-slip"
  | "entry-cap"
  | "size-cap"
  | "ratio-cap"
  | "malformed"
  | "not-found";

/** Thrown for any archive the guards refuse, with a machine-readable `code`. */
export class ArchiveError extends Error {
  readonly code: ArchiveErrorCode;

  constructor(
    code: ArchiveErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "ArchiveError";
    this.code = code;
  }
}

/** Zip-bomb bounds. Defaults are the SPEC §10.1 numbers. */
export interface ArchiveLimits {
  /** Maximum number of entries in the central directory. Default 10 000. */
  readonly maxEntries: number;
  /** Maximum total decompressed bytes. Default 1.5 GiB. */
  readonly maxTotalBytes: number;
  /**
   * Maximum inflated:compressed ratio for a single entry. Default 200.
   *
   * Not in SPEC §10.1's list, but the guard the two caps there cannot supply on
   * their own: it refuses a bomb on its *shape*, before the byte cap has to
   * absorb it. Deflate tops out near 1032:1, and real book content sits under
   * 20:1 (prose ~5:1, images and fonts ~1:1), so 200 leaves an order of
   * magnitude of headroom. Only applied past {@link RATIO_FLOOR_BYTES}, since
   * a tiny file with an extreme ratio is not a bomb.
   */
  readonly maxCompressionRatio: number;
}

/**
 * Inflated size below which {@link ArchiveBudget.checkRatio} does not fire.
 *
 * A 4 KiB stylesheet of repeated whitespace can beat any sane ratio and is
 * harmless; only entries big enough to matter are worth judging on ratio.
 */
export const RATIO_FLOOR_BYTES = 1_048_576;

/** SPEC §10.1 defaults: 10k entries, 1.5 GB decompressed, 200:1 per entry. */
export const DEFAULT_ARCHIVE_LIMITS: ArchiveLimits = {
  maxEntries: 10_000,
  maxTotalBytes: 1_610_612_736,
  maxCompressionRatio: 200,
};

/** Matches a Windows drive-letter prefix, e.g. `C:\` or `c:/`. */
const DRIVE_LETTER = /^[A-Za-z]:[\\/]/;

/**
 * True when `name` is a safe, archive-relative path.
 *
 * Rejects: empty names, NUL bytes, absolute POSIX paths, UNC/Windows absolute
 * paths, and any `..` segment (separators normalised so `..\` is caught too).
 * A trailing `/` (directory entry) is allowed.
 */
export function isSafeEntryPath(name: string): boolean {
  if (name.length === 0) return false;
  if (name.includes("\0")) return false;
  if (name.startsWith("/") || name.startsWith("\\")) return false;
  if (DRIVE_LETTER.test(name)) return false;
  for (const segment of name.split(/[/\\]/)) {
    if (segment === "..") return false;
  }
  return true;
}

/** {@link isSafeEntryPath} as an assertion. Throws `ArchiveError("zip-slip")`. */
export function assertSafeEntryPath(name: string): void {
  if (!isSafeEntryPath(name)) {
    throw new ArchiveError(
      "zip-slip",
      `unsafe archive entry path: ${JSON.stringify(name)}`,
    );
  }
}

/** True when the entry name denotes a directory rather than a file. */
export function isDirectoryEntry(name: string): boolean {
  return name.endsWith("/");
}

/**
 * Running tally of an archive scan. Enforces both caps incrementally so a bomb
 * is refused as soon as it is provably over budget, not after inflation.
 */
export class ArchiveBudget {
  readonly limits: ArchiveLimits;
  #entries = 0;
  #bytes = 0;

  constructor(limits: Partial<ArchiveLimits> = {}) {
    this.limits = { ...DEFAULT_ARCHIVE_LIMITS, ...limits };
  }

  get entries(): number {
    return this.#entries;
  }

  get bytes(): number {
    return this.#bytes;
  }

  /** Count one entry. Throws `ArchiveError("entry-cap")` past the limit. */
  countEntry(): void {
    this.#entries += 1;
    if (this.#entries > this.limits.maxEntries) {
      throw new ArchiveError(
        "entry-cap",
        `archive has more than ${this.limits.maxEntries} entries`,
      );
    }
  }

  /** Add decompressed bytes. Throws `ArchiveError("size-cap")` past the limit. */
  addBytes(bytes: number): void {
    if (!Number.isFinite(bytes) || bytes < 0) {
      throw new ArchiveError("malformed", `invalid entry size: ${bytes}`);
    }
    this.#bytes += bytes;
    if (this.#bytes > this.limits.maxTotalBytes) {
      throw new ArchiveError(
        "size-cap",
        `archive decompresses to more than ${this.limits.maxTotalBytes} bytes`,
      );
    }
  }

  /**
   * Refuse an entry whose inflated size dwarfs the bytes it was stored in.
   *
   * `compressed` comes from the archive and is attacker-controlled, but lying
   * about it only ever makes the ratio look *worse* — under-reporting the
   * stored size is what a bomb wants to do to the *uncompressed* field, and
   * that field is not consulted here. `inflated` must be a real, counted
   * length, not a declared one.
   *
   * @throws {ArchiveError} `ratio-cap`.
   */
  checkRatio(
    name: string,
    compressed: number | undefined,
    inflated: number,
  ): void {
    if (compressed === undefined || compressed <= 0) return;
    if (inflated <= RATIO_FLOOR_BYTES) return;
    const ratio = inflated / compressed;
    if (ratio > this.limits.maxCompressionRatio) {
      throw new ArchiveError(
        "ratio-cap",
        `archive entry ${JSON.stringify(name)} inflates ${Math.round(ratio)}:1, ` +
          `over the ${this.limits.maxCompressionRatio}:1 bound`,
      );
    }
  }
}
