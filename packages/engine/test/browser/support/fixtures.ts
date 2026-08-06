/**
 * Fixture access for the browser runner.
 *
 * The node suites read `fixtures/` off disk; here there is no filesystem, so
 * Vite serves the same read-only bytes (`?url` → `fetch`). `vitest.browser.
 * config.ts` keeps the repo root as Vite's root precisely so this resolves.
 */

import minimalEpubUrl from "../../../../../fixtures/minimal.epub?url";
import syntheticPanelsCbzUrl from "../../../../../fixtures/synthetic-panels.cbz?url";

export const EPUB_MIME = "application/epub+zip";
export const CBZ_MIME = "application/vnd.comicbook+zip";

/** Read a served fixture as bytes. */
async function bytesFrom(url: string): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`fixture ${url}: HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** `fixtures/minimal.epub` — two sections of `[section.paragraph]` markers. */
export function minimalEpubBytes(): Promise<Uint8Array<ArrayBuffer>> {
  return bytesFrom(minimalEpubUrl);
}

/** `fixtures/synthetic-panels.cbz` — six PNG comic pages (SPEC §5.3 fixture). */
export function syntheticPanelsCbzBytes(): Promise<Uint8Array<ArrayBuffer>> {
  return bytesFrom(syntheticPanelsCbzUrl);
}
