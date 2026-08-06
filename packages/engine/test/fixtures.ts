/**
 * Read-only access to `fixtures/` (CLAUDE.md hard rule: never modify or
 * regenerate). Tests read bytes; nothing here writes.
 */

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

/** Absolute path of a file in the repo-root `fixtures/` directory. */
export function fixturePath(name: string): string {
  return fileURLToPath(new URL(`../../../fixtures/${name}`, import.meta.url));
}

/** Read a fixture as bytes, over a plain `ArrayBuffer` so it is a valid `BlobPart`. */
export async function fixtureBytes(
  name: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const buffer = await readFile(fixturePath(name));
  const bytes = new Uint8Array(buffer.byteLength);
  bytes.set(buffer);
  return bytes;
}

/** Read a fixture as a `File`, so foliate-js can sniff name and MIME type. */
export async function fixtureFile(name: string, type: string): Promise<File> {
  const bytes = await fixtureBytes(name);
  return new File([bytes], name, { type });
}

export const MINIMAL_EPUB = "minimal.epub";
export const SYNTHETIC_PANELS_CBZ = "synthetic-panels.cbz";
export const EPUB_MIME = "application/epub+zip";
export const CBZ_MIME = "application/vnd.comicbook+zip";
