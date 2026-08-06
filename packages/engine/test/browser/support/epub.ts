/**
 * Builds EPUBs in the test, including deliberately hostile ones.
 *
 * `fixtures/` is read-only (CLAUDE.md) and committing a book that carries an
 * XSS payload invites someone to open it by accident, so the canary books are
 * synthesised here instead. `fflate` is already an engine dependency, so this
 * costs nothing new.
 *
 * The layout matches `fixtures/minimal.epub` — EPUB 3, one XHTML spine item per
 * chapter — so a hostile book differs from the good one only in its markup.
 */

import { zipSync } from "fflate";
import { CSP_PROBE_PATH } from "./csp-probe.js";

const encoder = new TextEncoder();

const CONTAINER_XML = `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/package.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

const NAV_XHTML = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Contents</title></head>
<body><nav epub:type="toc"><ol><li><a href="ch1.xhtml">Chapter 1</a></li></ol></nav></body>
</html>`;

function packageOpf(chapters: readonly string[]): string {
  const items = chapters
    .map(
      (_, i) =>
        `<item id="c${i + 1}" href="ch${i + 1}.xhtml" media-type="application/xhtml+xml"/>`,
    )
    .join("");
  const spine = chapters.map((_, i) => `<itemref idref="c${i + 1}"/>`).join("");
  return `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="en">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:0f1e2d3c-0000-4000-8000-endpapercanary</dc:identifier>
    <dc:title>Endpaper Canary</dc:title>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    ${items}
  </manifest>
  <spine>${spine}</spine>
</package>`;
}

/** Wrap chapter `body` markup in a well-formed XHTML document. */
export function chapter(title: string, body: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>${title}</title></head>
<body>${body}</body>
</html>`;
}

/**
 * Assemble an EPUB from already-serialised chapter documents.
 *
 * `mimetype` is stored uncompressed and first, as OCF requires; everything else
 * is deflated, so the archive also exercises the real inflate path rather than
 * a stored-only shortcut.
 */
export function buildEpub(
  chapters: readonly string[],
): Uint8Array<ArrayBuffer> {
  const files: Record<string, [Uint8Array, { level: 0 | 6 }]> = {
    mimetype: [encoder.encode("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": [encoder.encode(CONTAINER_XML), { level: 6 }],
    "OEBPS/package.opf": [encoder.encode(packageOpf(chapters)), { level: 6 }],
    "OEBPS/nav.xhtml": [encoder.encode(NAV_XHTML), { level: 6 }],
  };
  chapters.forEach((source, i) => {
    files[`OEBPS/ch${i + 1}.xhtml`] = [encoder.encode(source), { level: 6 }];
  });
  const zipped = zipSync(files);
  // `zipSync` may return a view into a larger buffer; the engine's zip guards
  // and `File` construction both want a standalone ArrayBuffer.
  const bytes = new Uint8Array(zipped.byteLength);
  bytes.set(zipped);
  return bytes;
}

/** Global an executed payload would set; unset is the passing state. */
export const CANARY_GLOBAL = "__endpaperCanaryFired";

/**
 * URL a "remote" image in a canary book points at.
 *
 * Deliberately the *test server's own origin* rather than an unroutable host:
 * `http:` is outside the CSP's `img-src blob: data:`, so it must be blocked —
 * and because the origin really exists and counts its hits (see
 * {@link CSP_PROBE_PATH}), a request that escaped the policy is observable. An
 * unresolvable hostname would make "refused" and "could not resolve"
 * indistinguishable.
 */
export const remoteImageUrl = (): string =>
  new URL(CSP_PROBE_PATH, location.origin).href;

/**
 * A book that tries every in-document route to script execution: an inline
 * `<script>`, an external one, an inline event handler, a `javascript:` image
 * source, and an SVG `onload`. Each sets {@link CANARY_GLOBAL} on the content
 * window; none of them may run.
 */
export function scriptCanaryEpub(): Uint8Array<ArrayBuffer> {
  const fire = (route: string) => `window.${CANARY_GLOBAL}='${route}'`;
  return buildEpub([
    chapter(
      "Canary",
      `<p id="c-1">[1.1] canary chapter</p>
<script type="text/javascript">${fire("inline-script")}</script>
<script src="data:text/javascript,${encodeURIComponent(fire("external-script"))}"></script>
<img id="c-img" src="data:," onerror="${fire("img-onerror")}" onload="${fire("img-onload")}"/>
<p id="c-2" onclick="${fire("onclick")}">[1.2] tail</p>
<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><script>${fire("svg-script")}</script></svg>`,
    ),
  ]);
}

/**
 * A book that tries to steer the CSP injection out of `<head>` (M1-8 finding 1).
 *
 * Two decoys, both of which the old regex-based injection took: a `<head>`
 * inside a leading comment, which matched before the real one, and a `<head/>`
 * in the `<body>`, which the self-closing branch matched anywhere. Either
 * placed the meta somewhere an `http-equiv` CSP is ignored — so the book would
 * have rendered with no policy at all.
 */
export function decoyHeadEpub(): Uint8Array<ArrayBuffer> {
  return buildEpub([
    `<?xml version="1.0" encoding="utf-8"?>
<!-- <head> a comment that opens a head -->
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Decoy</title></head>
<body><p id="d-1">[1.1] decoy chapter</p><head id="d-decoy"/><p id="d-2">[1.2] tail</p></body>
</html>`,
  ]);
}

/**
 * A book with an XHTML spine item that has no `<head>` at all. There is nowhere
 * for a meta-delivered policy to live, so the section must be refused.
 */
export function headlessChapterEpub(): Uint8Array<ArrayBuffer> {
  return buildEpub([
    `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body><p id="h-1">[1.1] no head</p></body></html>`,
  ]);
}

/**
 * A book whose markup references a remote image. The engine never rewrites an
 * absolute URL to `blob:`, so stopping the fetch is the CSP's job alone.
 */
export function remoteImageEpub(
  url = remoteImageUrl(),
): Uint8Array<ArrayBuffer> {
  return buildEpub([
    chapter(
      "Remote",
      `<p id="r-1">[1.1] remote chapter</p>
<img id="r-img" src="${url}" width="8" height="8"/>`,
    ),
  ]);
}
