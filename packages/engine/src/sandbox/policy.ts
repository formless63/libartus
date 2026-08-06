/**
 * SPEC §5.2 content policy: the sandbox attribute the content iframe must
 * carry, and the CSP injected into every content document.
 *
 * Both are plain data so the tripwire test (`test/sandbox.tripwire.test.ts`)
 * can assert them literally — any drift in either string fails `pnpm check`.
 */

import { EngineError } from "../errors.js";

/**
 * The **only** sandbox value a content iframe may carry (SPEC §5.2, amended
 * 2026-08-06). `allow-same-origin` is required because foliate-js paginates by
 * driving the content DOM from the host context; the *absence* of
 * `allow-scripts` is the load-bearing control.
 */
export const CONTENT_SANDBOX = "allow-same-origin";

/** True when `value` is exactly the SPEC §5.2 sandbox token set. */
export function isContentSandbox(value: string | null): boolean {
  if (value === null) return false;
  const tokens = value.split(/\s+/).filter(Boolean);
  return tokens.length === 1 && tokens[0] === CONTENT_SANDBOX;
}

export interface ContentPolicyOptions {
  /**
   * Per-book opt-in (SPEC §5.2): relaxes `img`/`media`/`font` to `https:` on
   * top of `blob:`/`data:`. Nothing else moves — `script-src`, `connect-src`
   * and `frame-src` stay `'none'` whatever the user opts into.
   */
  readonly allowRemoteResources?: boolean;
}

/**
 * Build the CSP for a content document.
 *
 * `style-src` carries `'unsafe-inline'` deliberately: foliate-js paginates by
 * appending `<style>` elements to the content document (paginator.js's
 * `afterLoad`), and EPUB content leans on inline `<style>`/`style=` throughout.
 * Blocking those breaks rendering, and it buys nothing — CSS can only exfiltrate
 * through fetches, and every fetch directive here is `blob:`/`data:`/`'none'`.
 */
export function contentSecurityPolicy(
  options: ContentPolicyOptions = {},
): string {
  const remote = options.allowRemoteResources === true ? " https:" : "";
  return [
    "default-src 'none'",
    "script-src 'none'",
    "style-src 'unsafe-inline' blob: data:",
    `img-src blob: data:${remote}`,
    `font-src blob: data:${remote}`,
    `media-src blob: data:${remote}`,
    "connect-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

/** Default policy: no remote loads at all. */
export const LOCAL_ONLY_CSP = contentSecurityPolicy();

/** Policy for books the user opted into remote resources for. */
export const REMOTE_ALLOWED_CSP = contentSecurityPolicy({
  allowRemoteResources: true,
});

/** Media types parsed as XML, where a missing `<head>` cannot be papered over. */
const XML_MEDIA_TYPES = new Set([
  "application/xhtml+xml",
  "application/xml",
  "text/xml",
  "image/svg+xml",
]);

const HEAD_OPEN = /<head(\s[^>]*)?>/i;
const HEAD_SELF_CLOSING = /<head(\s[^>]*?)?\/>/i;
const HTML_OPEN = /<html(\s[^>]*)?>/i;

function metaTag(policy: string): string {
  if (policy.includes('"')) {
    // Would break out of the attribute; policies are built here, so this is a
    // programming error rather than untrusted input.
    throw new EngineError("content policy must not contain a quote character");
  }
  // Self-closing so the same string is valid in both HTML and XHTML parsers.
  return `<meta http-equiv="Content-Security-Policy" content="${policy}"/>`;
}

/**
 * Insert the CSP `<meta>` as the first thing in `<head>` of a content document,
 * so it is in force before the parser reaches any resource reference.
 *
 * Works on the serialised source, not on a parsed DOM: an XHTML round-trip
 * through DOMParser/XMLSerializer would perturb the node structure CFIs are
 * built from, and re-serialising book markup in the host context is exactly
 * what SPEC §10.1 tells us not to get creative with.
 *
 * @throws {EngineError} for XML documents with no `<head>` (SVG spine items) —
 * meta-delivered CSP has nowhere to live there, so the section fails closed.
 */
export function injectContentSecurityPolicy(
  source: string,
  mediaType: string,
  policy: string,
): string {
  const meta = metaTag(policy);

  const selfClosing = HEAD_SELF_CLOSING.exec(source);
  if (selfClosing) {
    return source.replace(
      HEAD_SELF_CLOSING,
      `<head${selfClosing[1] ?? ""}>${meta}</head>`,
    );
  }

  const head = HEAD_OPEN.exec(source);
  if (head) {
    const at = head.index + head[0].length;
    return source.slice(0, at) + meta + source.slice(at);
  }

  const type = mediaType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (XML_MEDIA_TYPES.has(type)) {
    throw new EngineError(
      `cannot inject CSP into ${type} document without a <head> element ` +
        "(SPEC §5.2: content is refused rather than rendered unprotected)",
    );
  }

  // HTML parsing is lenient: a leading <meta> is hoisted into the implied
  // <head>. This is the path CBZ pages take (foliate's comic-book.js emits a
  // bare `<body><img>`).
  const html = HTML_OPEN.exec(source);
  if (html) {
    const at = html.index + html[0].length;
    return source.slice(0, at) + meta + source.slice(at);
  }
  return meta + source;
}
