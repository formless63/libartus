/**
 * Default image decoder for the panelizer's comic-host path.
 *
 * The panelizer takes decoded RGBA pixels ({@link ImageDataLike}); a comic page
 * is encoded bytes (PNG/JPEG/WebP/…). This bridges the two using the platform's
 * own image pipeline — `createImageBitmap` plus a 2D canvas — so no image codec
 * is bundled and every format the browser can paint is supported.
 *
 * Browser/worker only: `createImageBitmap` and a canvas context are required.
 * Headless callers (Node/jsdom tests) have neither, so the comic host takes the
 * decoder as an injectable option ({@link FoliateHostOptions.decodeImage}) and
 * tests pass a byte-level PNG decoder instead of this one.
 */

import type { ImageDataLike } from "../panelizer/index.js";

/** Turn encoded image bytes into decoded RGBA pixels for the panelizer. */
export type ImageDecoder = (bytes: Uint8Array) => Promise<ImageDataLike>;

type Canvas2DContext =
  | CanvasRenderingContext2D
  | OffscreenCanvasRenderingContext2D;

/** A 2D context sized to `width × height`, from whichever canvas exists. */
function makeContext(width: number, height: number): Canvas2DContext {
  if (typeof OffscreenCanvas === "function") {
    const context = new OffscreenCanvas(width, height).getContext("2d");
    if (context) return context;
  }
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (context) return context;
  }
  throw new Error("panel decode: no 2D canvas context is available here");
}

/**
 * Decode via `createImageBitmap` + a 2D canvas.
 *
 * The bytes are copied into a standalone buffer before wrapping in a `Blob`,
 * since a provider's `Uint8Array` may be a view into a larger buffer. The
 * decoded bitmap is closed promptly so a fast comic read does not pile up
 * GPU-backed bitmaps.
 */
export const decodeImageBitmap: ImageDecoder = async (bytes) => {
  if (typeof createImageBitmap !== "function") {
    throw new Error(
      "panel decode: createImageBitmap is unavailable here; supply a decoder " +
        "via FoliateHostOptions.decodeImage",
    );
  }
  const part = bytes.slice().buffer;
  const bitmap = await createImageBitmap(new Blob([part]));
  try {
    const { width, height } = bitmap;
    const context = makeContext(width, height);
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    return { width, height, data };
  } finally {
    bitmap.close?.();
  }
};
