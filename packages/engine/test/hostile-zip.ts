/**
 * Crafted archives for the SPEC §10.1 guards.
 *
 * `fixtures/` is read-only (CLAUDE.md) and a committed zip bomb is a trap for
 * whoever unpacks the repo, so hostile archives are synthesised in the test.
 *
 * The interesting one is an archive that **under-reports** an entry's
 * uncompressed size: every size field a reader can cheaply consult says the
 * entry is tiny, and only inflating it reveals otherwise. `fflate`'s `zipSync`
 * writes honest headers, so the lie is patched in afterwards — both in the
 * local file header and in the central directory, since readers disagree about
 * which one they trust.
 */

import { zipSync } from "fflate";

/** Offsets of the uncompressed-size field, per APPNOTE.txt §4.3.7 / §4.3.12. */
const LOCAL_UNCOMPRESSED_SIZE = 22;
const CENTRAL_UNCOMPRESSED_SIZE = 24;
const CENTRAL_HEADER_FIXED = 46;
const EOCD_SIGNATURE = 0x06054b50;
const EOCD_MIN_SIZE = 22;

const decoder = new TextDecoder();

function findEndOfCentralDirectory(view: DataView, length: number): number {
  for (let at = length - EOCD_MIN_SIZE; at >= 0; at--) {
    if (view.getUint32(at, true) === EOCD_SIGNATURE) return at;
  }
  throw new Error("crafted archive has no end-of-central-directory record");
}

/**
 * Rewrite the declared uncompressed size of the named entries, in both header
 * copies, leaving the compressed data (and its CRC) untouched.
 */
function underReportSizes(
  bytes: Uint8Array,
  sizes: Readonly<Record<string, number>>,
): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEndOfCentralDirectory(view, bytes.byteLength);
  const count = view.getUint16(eocd + 10, true);

  let at = view.getUint32(eocd + 16, true);
  for (let index = 0; index < count; index++) {
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const localHeader = view.getUint32(at + 42, true);
    const name = decoder.decode(
      bytes.subarray(
        at + CENTRAL_HEADER_FIXED,
        at + CENTRAL_HEADER_FIXED + nameLength,
      ),
    );
    const lie = sizes[name];
    if (lie !== undefined) {
      view.setUint32(at + CENTRAL_UNCOMPRESSED_SIZE, lie, true);
      view.setUint32(localHeader + LOCAL_UNCOMPRESSED_SIZE, lie, true);
    }
    at += CENTRAL_HEADER_FIXED + nameLength + extraLength + commentLength;
  }
  return bytes;
}

/**
 * A zip whose entries inflate to what `files` says, but whose headers claim the
 * sizes in `declared`.
 *
 * Entries are deflated at level 9 so the lie is reachable: a stored entry's
 * compressed and uncompressed sizes are the same field twice over.
 */
export function underReportingZip(
  files: Readonly<Record<string, Uint8Array>>,
  declared: Readonly<Record<string, number>>,
): Uint8Array<ArrayBuffer> {
  const zipped = zipSync({ ...files }, { level: 9 });
  const bytes = new Uint8Array(zipped.byteLength);
  bytes.set(zipped);
  return underReportSizes(bytes, declared) as Uint8Array<ArrayBuffer>;
}

/**
 * `length` bytes that deflate to almost nothing — the payload half of a bomb.
 * Zeroed, so the ratio is deflate's practical ceiling rather than a guess.
 */
export function compressibleBytes(length: number): Uint8Array {
  return new Uint8Array(length);
}
