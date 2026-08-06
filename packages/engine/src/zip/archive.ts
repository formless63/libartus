/**
 * Guarded zip reader (EPUB/CBZ) — SPEC §5.2 / §10.1.
 *
 * There is deliberately no unguarded entry point: `openArchive` is the only way
 * the engine reads a zip, and every entry passes {@link assertSafeEntryPath}
 * and the {@link ArchiveBudget} caps before its bytes are handed back.
 */

import { unzipSync } from "fflate";
import {
  ArchiveBudget,
  ArchiveError,
  type ArchiveLimits,
  assertSafeEntryPath,
  isDirectoryEntry,
} from "./guards.js";

/** One file entry, in central-directory order. */
export interface ArchiveEntry {
  readonly name: string;
  /** Decompressed size in bytes. */
  readonly size: number;
}

/** A validated, fully-read archive. */
export interface Archive {
  /** File entries in archive order; directory entries are dropped. */
  readonly entries: readonly ArchiveEntry[];
  /** Entry names in archive order. */
  readonly names: readonly string[];
  /** Total decompressed bytes across all entries. */
  readonly totalBytes: number;
  read(name: string): Uint8Array | undefined;
  readText(name: string): string | undefined;
}

const decoder = new TextDecoder();

/**
 * Read every entry of a zip after enforcing the SPEC §10.1 guards.
 *
 * @throws {ArchiveError} `zip-slip` for traversal/absolute paths, `entry-cap`
 * past the entry limit, `size-cap` past the decompressed-byte limit, and
 * `malformed` for anything fflate cannot parse.
 */
export function openArchive(
  bytes: Uint8Array,
  limits: Partial<ArchiveLimits> = {},
): Archive {
  const budget = new ArchiveBudget(limits);

  let raw: Record<string, Uint8Array>;
  try {
    raw = unzipSync(bytes, {
      filter: (file) => {
        // Guards run over the central directory, before any inflation, so a
        // hostile archive is rejected on its declared shape alone.
        assertSafeEntryPath(file.name);
        if (isDirectoryEntry(file.name)) return false;
        budget.countEntry();
        budget.addBytes(file.originalSize);
        return true;
      },
    });
  } catch (error) {
    if (error instanceof ArchiveError) throw error;
    throw new ArchiveError("malformed", "could not read zip archive", {
      cause: error,
    });
  }

  // Re-check against what actually came out: a zip's declared `originalSize`
  // is attacker-controlled and can under-report the real inflated length.
  const actual = new ArchiveBudget(limits);
  const entries: ArchiveEntry[] = [];
  for (const [name, data] of Object.entries(raw)) {
    actual.countEntry();
    actual.addBytes(data.length);
    entries.push({ name, size: data.length });
  }

  const files = new Map(Object.entries(raw));
  return {
    entries,
    names: entries.map((entry) => entry.name),
    totalBytes: actual.bytes,
    read: (name) => files.get(name),
    readText(name) {
      const data = files.get(name);
      return data === undefined ? undefined : decoder.decode(data);
    },
  };
}

/**
 * Walk the central directory and apply the guards without inflating anything.
 *
 * Used as a pre-flight before handing a file to a third-party reader
 * (foliate-js unzips with its own vendored zip.js), so a hostile archive is
 * refused on our side before it reaches code we do not control. Sizes reported
 * here are the archive's *declared* sizes — trustworthy enough to reject a
 * bomb, not to trust afterwards; {@link openArchive} re-checks real lengths.
 *
 * @throws {ArchiveError} for the same reasons as {@link openArchive}.
 */
export function scanArchive(
  bytes: Uint8Array,
  limits: Partial<ArchiveLimits> = {},
): readonly ArchiveEntry[] {
  const budget = new ArchiveBudget(limits);
  const entries: ArchiveEntry[] = [];
  try {
    unzipSync(bytes, {
      filter: (file) => {
        assertSafeEntryPath(file.name);
        if (!isDirectoryEntry(file.name)) {
          budget.countEntry();
          budget.addBytes(file.originalSize);
          entries.push({ name: file.name, size: file.originalSize });
        }
        return false; // never inflate: this is a metadata-only pass
      },
    });
  } catch (error) {
    if (error instanceof ArchiveError) throw error;
    throw new ArchiveError("malformed", "could not read zip archive", {
      cause: error,
    });
  }
  return entries;
}
