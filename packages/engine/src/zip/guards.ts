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
  | "unsafe-name"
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
 * Path segments that are not filenames so much as booby traps for any code that
 * indexes entries by name into a plain object.
 *
 * `__proto__` is the one JavaScript treats specially on *assignment*:
 * `obj["__proto__"] = value` invokes a setter on `Object.prototype` instead of
 * creating a property, so the entry vanishes and the object's prototype becomes
 * `value` — after which anything walking the object with `for…in` enumerates
 * that value's keys as if they were entries. `constructor` and `prototype` are
 * only dangerous on *lookup* (`record[name]` finds an inherited function rather
 * than the `undefined` the caller expects), which is a smaller trap but the
 * same shape, and no book has a file by any of these names. Refusing all three
 * costs nothing and keeps the rule statable in one line: an entry name may not
 * be a JavaScript prototype key.
 */
const POLLUTING_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * True when `name` is a safe, archive-relative path.
 *
 * Rejects: empty names, NUL bytes, absolute POSIX paths, UNC/Windows absolute
 * paths, any `..` segment (separators normalised so `..\` is caught too), and
 * any {@link POLLUTING_SEGMENTS} segment. A trailing `/` (directory entry) is
 * allowed.
 */
export function isSafeEntryPath(name: string): boolean {
  return entryPathFault(name) === null;
}

/** The reason `name` is unsafe, or `null` if it is fine. */
function entryPathFault(name: string): ArchiveErrorCode | null {
  if (name.length === 0) return "zip-slip";
  if (name.includes("\0")) return "zip-slip";
  if (name.startsWith("/") || name.startsWith("\\")) return "zip-slip";
  if (DRIVE_LETTER.test(name)) return "zip-slip";
  for (const segment of name.split(/[/\\]/)) {
    if (segment === "..") return "zip-slip";
    if (POLLUTING_SEGMENTS.has(segment)) return "unsafe-name";
  }
  return null;
}

/**
 * {@link isSafeEntryPath} as an assertion.
 *
 * @throws {ArchiveError} `zip-slip` for traversal and absolute paths,
 * `unsafe-name` for a prototype-polluting segment.
 */
export function assertSafeEntryPath(name: string): void {
  const fault = entryPathFault(name);
  if (fault !== null) {
    throw new ArchiveError(
      fault,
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
   * `compressed` comes from the archive and is attacker-controlled: inflating
   * that number shrinks the ratio and can buy a bomb past this bound. It cannot
   * buy it past the byte cap, though, which is charged on counted output and is
   * the guarantee — this check is the cheap shape test that fires first.
   * `inflated` must likewise be a real, counted length, never a declared one.
   *
   * A `compressed` that is missing or nonsensical is **not** a pass. Local
   * headers omit the stored size whenever an entry was written with a data
   * descriptor (general-purpose bit 3), which is a thing any streaming writer
   * does and therefore a thing an attacker can choose to do — so treating
   * "unknown" as "fine" would let a bomb switch this guard off from the
   * outside. Callers that can recover the size elsewhere (the central directory
   * carries it even then) should do so before calling; past that, an entry
   * whose expansion cannot be bounded is refused.
   *
   * @throws {ArchiveError} `ratio-cap`.
   */
  checkRatio(
    name: string,
    compressed: number | undefined,
    inflated: number,
  ): void {
    if (inflated <= RATIO_FLOOR_BYTES) return;
    if (
      compressed === undefined ||
      !Number.isFinite(compressed) ||
      compressed <= 0
    ) {
      throw new ArchiveError(
        "ratio-cap",
        `archive entry ${JSON.stringify(name)} declares no stored size, so ` +
          `its ${inflated}-byte expansion cannot be bounded`,
      );
    }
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
