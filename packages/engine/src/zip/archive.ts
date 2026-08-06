/**
 * Guarded zip reader (EPUB/CBZ) — SPEC §5.2 / §10.1.
 *
 * There is deliberately no unguarded entry point: `openArchive` is the only way
 * the engine reads a zip, and every entry passes {@link assertSafeEntryPath}
 * and the {@link ArchiveBudget} caps before its bytes are handed back.
 *
 * The caps are enforced on **counted** inflated bytes, not on the sizes the
 * archive declares. That distinction is the whole point: a zip's central
 * directory is attacker-controlled, and `unzipSync` *trusts* the declared
 * `originalSize` — it truncates output to it — so an archive that under-reports
 * its uncompressed sizes reads back as if it were small. Only a streaming
 * inflate that tallies what actually comes out can bound a bomb, and it does so
 * while the bytes are still arriving, so nothing over budget is ever fully
 * materialised.
 */

import { Unzip, UnzipInflate, unzipSync, zipSync } from "fflate";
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
 * Compressed bytes fed to the inflater per step.
 *
 * Bounds how far past the byte cap a bomb can push before the guard fires:
 * fflate emits output for a chunk in one go, so the transient overshoot is at
 * most `chunk × deflate's 1032:1 ceiling` ≈ 66 MiB, instead of the whole
 * inflated stream.
 */
const INPUT_CHUNK_BYTES = 65_536;

function concat(chunks: readonly Uint8Array[], length: number): Uint8Array {
  const out = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * Inflate every entry, charging **real** output bytes to `budget` as they
 * arrive and refusing implausible per-entry compression ratios.
 *
 * Streams rather than using `unzipSync` for two reasons: `unzipSync` sizes its
 * output from the declared `originalSize` (so it cannot see an under-report),
 * and it has no point at which a guard can interrupt a bomb mid-inflation.
 */
function inflateGuarded(
  bytes: Uint8Array,
  budget: ArchiveBudget,
): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const unzip = new Unzip();
  unzip.register(UnzipInflate);

  unzip.onfile = (file) => {
    assertSafeEntryPath(file.name);
    // Directory entries carry no data; never start them.
    if (isDirectoryEntry(file.name)) return;
    budget.countEntry();

    const chunks: Uint8Array[] = [];
    let length = 0;
    file.ondata = (error, chunk, final) => {
      if (error) {
        // fflate catches whatever a handler throws and re-delivers it here, so
        // a guard that already fired must not be relabelled as a parse failure.
        if (error instanceof ArchiveError) throw error;
        throw new ArchiveError(
          "malformed",
          `could not inflate archive entry ${JSON.stringify(file.name)}`,
          { cause: error },
        );
      }
      if (chunk.length > 0) {
        budget.addBytes(chunk.length);
        chunks.push(chunk);
        length += chunk.length;
      }
      if (final) {
        budget.checkRatio(file.name, file.size, length);
        files.set(file.name, concat(chunks, length));
      }
    };
    file.start();
  };

  try {
    for (let at = 0; at < bytes.length; at += INPUT_CHUNK_BYTES) {
      const end = Math.min(at + INPUT_CHUNK_BYTES, bytes.length);
      unzip.push(bytes.subarray(at, end), end === bytes.length);
    }
  } catch (error) {
    if (error instanceof ArchiveError) throw error;
    throw new ArchiveError("malformed", "could not read zip archive", {
      cause: error,
    });
  }
  return files;
}

/**
 * Read every entry of a zip after enforcing the SPEC §10.1 guards.
 *
 * Two passes, and both are load-bearing. {@link scanArchive} walks the central
 * directory first — that is the directory zip readers dispatch on, so it is
 * where zip-slip and the declared caps have to be checked, and it is also what
 * turns garbage input into a clean `malformed`. The second pass inflates,
 * counts the bytes that really come out, and refuses the archive if they exceed
 * the caps the declared sizes claimed to satisfy.
 *
 * @throws {ArchiveError} `zip-slip` for traversal/absolute paths, `entry-cap`
 * past the entry limit, `size-cap` past the decompressed-byte limit,
 * `ratio-cap` for an entry that inflates implausibly far, and `malformed` for
 * anything unreadable — including a central-directory entry with no body.
 */
export function openArchive(
  bytes: Uint8Array,
  limits: Partial<ArchiveLimits> = {},
): Archive {
  const declared = scanArchive(bytes, limits);
  const inflated = inflateGuarded(bytes, new ArchiveBudget(limits));

  // The central directory is authoritative: it is what a zip reader resolves
  // names against, so an entry listed there and absent from the body is an
  // ambiguity we refuse rather than paper over.
  const files = new Map<string, Uint8Array>();
  const entries: ArchiveEntry[] = [];
  let totalBytes = 0;
  for (const entry of declared) {
    const data = inflated.get(entry.name);
    if (!data) {
      throw new ArchiveError(
        "malformed",
        `archive entry ${JSON.stringify(entry.name)} is in the central ` +
          "directory but has no body",
      );
    }
    files.set(entry.name, data);
    entries.push({ name: entry.name, size: data.length });
    totalBytes += data.length;
  }

  return {
    entries,
    names: entries.map((entry) => entry.name),
    totalBytes,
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
 * A cheap pre-flight: sizes reported here are the archive's *declared* sizes,
 * which are enough to reject an archive that admits to being a bomb, and worth
 * nothing against one that lies. {@link openArchive} runs this first and then
 * counts the real bytes.
 *
 * @throws {ArchiveError} for the same reasons as {@link openArchive}, minus the
 * ones only inflation can detect.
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

/**
 * Re-encode a validated {@link Archive} as a zip in which every entry is
 * **stored**, not deflated.
 *
 * This is how §10.1's caps reach code the engine does not own. foliate-js
 * unzips with its own vendored zip.js, which has no caps at all and inflates
 * lazily long after our guards have run — so handing it the original bytes
 * hands it whatever the original bytes decompress to. Handing it this instead
 * means there is nothing left to decompress: every entry's declared size is its
 * real size because we just measured it, and a stored entry cannot expand.
 *
 * Entry order follows {@link Archive.entries} (integer-like names aside, which
 * JS object key ordering hoists); nothing downstream depends on it — foliate's
 * comic-book reader sorts, and its EPUB reader resolves by name.
 */
export function repackArchive(archive: Archive): Uint8Array<ArrayBuffer> {
  const record: Record<string, Uint8Array> = {};
  for (const entry of archive.entries) {
    const data = archive.read(entry.name);
    if (data) record[entry.name] = data;
  }
  const zipped = zipSync(record, { level: 0 });
  // `zipSync` may hand back a view into a larger buffer; `File`/`Blob` want a
  // standalone one.
  const bytes = new Uint8Array(zipped.byteLength);
  bytes.set(zipped);
  return bytes;
}
