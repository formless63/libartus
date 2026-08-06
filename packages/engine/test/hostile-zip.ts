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

const LOCAL_HEADER_FIXED = 30;

/**
 * An archive with one entry renamed, in both header copies.
 *
 * The point is names `fflate` cannot be asked to write: `zipSync` takes its
 * input as an object keyed by filename, so an entry called `__proto__` breaks
 * the writer before it can produce the archive that breaks the reader. Building
 * it under an alias and patching the bytes is the way to get one. Names must be
 * the same byte length so no offset moves.
 */
export function renameEntry(
  bytes: Uint8Array<ArrayBuffer>,
  from: string,
  to: string,
): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const before = encoder.encode(from);
  const after = encoder.encode(to);
  if (before.length !== after.length) {
    throw new Error(`cannot rename ${from} to ${to}: different byte lengths`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEndOfCentralDirectory(view, bytes.byteLength);
  const count = view.getUint16(eocd + 10, true);

  let at = view.getUint32(eocd + 16, true);
  for (let index = 0; index < count; index++) {
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const localHeader = view.getUint32(at + 42, true);
    const nameAt = at + CENTRAL_HEADER_FIXED;
    if (decoder.decode(bytes.subarray(nameAt, nameAt + nameLength)) === from) {
      bytes.set(after, nameAt);
      bytes.set(after, localHeader + LOCAL_HEADER_FIXED);
    }
    at += CENTRAL_HEADER_FIXED + nameLength + extraLength + commentLength;
  }
  return bytes;
}

/** General-purpose bit 3: sizes follow the data instead of preceding it. */
const GP_DATA_DESCRIPTOR = 0x08;
const LOCAL_GP_FLAGS = 6;
const LOCAL_CRC = 14;
const DATA_DESCRIPTOR_SIGNATURE = 0x08074b50;
const DATA_DESCRIPTOR_SIZE = 16;
const EOCD_CD_OFFSET = 16;

/**
 * A single-entry zip written the way a streaming producer writes one: the local
 * header's CRC and sizes are zero, bit 3 is set, and the real figures follow the
 * compressed data in a data descriptor.
 *
 * This is a perfectly ordinary archive — anything that zips on the fly (a
 * server streaming a CBZ, `zip -fd`) emits them — but it is also the shape that
 * hides an entry's compressed size from a *streaming* reader, which has not
 * reached the descriptor when it needs the number. Only the central directory
 * has it up front.
 *
 * `fflate` writes honest, non-streaming headers, so the descriptor is grafted on
 * afterwards and the end-of-central-directory pointer moved past it.
 */
export function dataDescriptorZip(
  name: string,
  data: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const source = new Uint8Array(zipSync({ [name]: data }, { level: 9 }));
  const from = new DataView(source.buffer);
  const eocd = findEndOfCentralDirectory(from, source.byteLength);
  const centralDirectory = from.getUint32(eocd + EOCD_CD_OFFSET, true);
  const crc = from.getUint32(LOCAL_CRC, true);
  const compressed = from.getUint32(LOCAL_CRC + 4, true);
  const uncompressed = from.getUint32(LOCAL_CRC + 8, true);

  const out = new Uint8Array(source.byteLength + DATA_DESCRIPTOR_SIZE);
  out.set(source.subarray(0, centralDirectory));
  out.set(
    source.subarray(centralDirectory),
    centralDirectory + DATA_DESCRIPTOR_SIZE,
  );

  const to = new DataView(out.buffer);
  to.setUint32(centralDirectory, DATA_DESCRIPTOR_SIGNATURE, true);
  to.setUint32(centralDirectory + 4, crc, true);
  to.setUint32(centralDirectory + 8, compressed, true);
  to.setUint32(centralDirectory + 12, uncompressed, true);

  // The local header now promises nothing; the descriptor and the central
  // directory carry the truth.
  to.setUint16(
    LOCAL_GP_FLAGS,
    to.getUint16(LOCAL_GP_FLAGS, true) | GP_DATA_DESCRIPTOR,
    true,
  );
  to.setUint32(LOCAL_CRC, 0, true);
  to.setUint32(LOCAL_CRC + 4, 0, true);
  to.setUint32(LOCAL_CRC + 8, 0, true);
  to.setUint32(
    eocd + DATA_DESCRIPTOR_SIZE + EOCD_CD_OFFSET,
    centralDirectory + DATA_DESCRIPTOR_SIZE,
    true,
  );
  return out as Uint8Array<ArrayBuffer>;
}
