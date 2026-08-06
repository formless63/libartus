/**
 * Minimal PNG decoder for tests.
 *
 * The panelizer takes decoded RGBA pixels, so tests need *some* way to turn the
 * `synthetic-panels.cbz` pages into `ImageDataLike`. Rather than add an image
 * dependency, this decodes the narrow PNG profile those fixtures actually use
 * (8-bit, non-interlaced, greyscale/RGB/RGBA) with `fflate`, which the engine
 * already depends on for zip. Not a general-purpose decoder: it rejects
 * anything outside that profile loudly instead of guessing.
 */

import { unzlibSync } from "fflate";
import type { ImageDataLike } from "../src/panelizer/index.js";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Channels per pixel for the PNG colour types this decoder accepts. */
const CHANNELS: Readonly<Record<number, number>> = {
  0: 1, // greyscale
  2: 3, // truecolour
  4: 2, // greyscale + alpha
  6: 4, // truecolour + alpha
};

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Reverse the per-scanline PNG filters in place, returning packed samples. */
function unfilter(
  raw: Uint8Array,
  width: number,
  height: number,
  bytesPerPixel: number,
): Uint8Array {
  const stride = width * bytesPerPixel;
  const out = new Uint8Array(stride * height);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    const line = out.subarray(y * stride, (y + 1) * stride);
    const prev = y === 0 ? null : out.subarray((y - 1) * stride, y * stride);
    for (let i = 0; i < stride; i++) {
      const x = raw[pos + i] ?? 0;
      const a = i >= bytesPerPixel ? (line[i - bytesPerPixel] ?? 0) : 0;
      const b = prev ? (prev[i] ?? 0) : 0;
      const c = prev && i >= bytesPerPixel ? (prev[i - bytesPerPixel] ?? 0) : 0;
      let value: number;
      switch (filter) {
        case 0:
          value = x;
          break;
        case 1:
          value = x + a;
          break;
        case 2:
          value = x + b;
          break;
        case 3:
          value = x + ((a + b) >> 1);
          break;
        case 4:
          value = x + paeth(a, b, c);
          break;
        default:
          throw new Error(`png: unsupported filter ${filter} on row ${y}`);
      }
      line[i] = value & 0xff;
    }
    pos += stride;
  }
  return out;
}

/** Decode a PNG into RGBA pixels. Throws on anything outside the test profile. */
export function decodePng(bytes: Uint8Array): ImageDataLike {
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) throw new Error("png: bad signature");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat: Uint8Array[] = [];

  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(
      bytes[offset + 4] ?? 0,
      bytes[offset + 5] ?? 0,
      bytes[offset + 6] ?? 0,
      bytes[offset + 7] ?? 0,
    );
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      bitDepth = body[8] ?? 0;
      colorType = body[9] ?? 0;
      if (body[12] !== 0) throw new Error("png: interlaced images unsupported");
    } else if (type === "IDAT") {
      idat.push(body);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }

  if (bitDepth !== 8) throw new Error(`png: unsupported bit depth ${bitDepth}`);
  const channels = CHANNELS[colorType];
  if (channels === undefined) {
    throw new Error(`png: unsupported colour type ${colorType}`);
  }

  let compressed: Uint8Array;
  if (idat.length === 1) {
    compressed = idat[0] as Uint8Array;
  } else {
    const total = idat.reduce((sum, chunk) => sum + chunk.length, 0);
    compressed = new Uint8Array(total);
    let at = 0;
    for (const chunk of idat) {
      compressed.set(chunk, at);
      at += chunk.length;
    }
  }

  const samples = unfilter(unzlibSync(compressed), width, height, channels);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (
    let i = 0, s = 0, d = 0;
    i < width * height;
    i++, s += channels, d += 4
  ) {
    if (channels <= 2) {
      const grey = samples[s] ?? 0;
      rgba[d] = grey;
      rgba[d + 1] = grey;
      rgba[d + 2] = grey;
      rgba[d + 3] = channels === 2 ? (samples[s + 1] ?? 255) : 255;
    } else {
      rgba[d] = samples[s] ?? 0;
      rgba[d + 1] = samples[s + 1] ?? 0;
      rgba[d + 2] = samples[s + 2] ?? 0;
      rgba[d + 3] = channels === 4 ? (samples[s + 3] ?? 255) : 255;
    }
  }
  return { width, height, data: rgba };
}
