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

/** Attribute name of the meta this module injects, lower-cased. */
const CSP_HTTP_EQUIV = "content-security-policy";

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
 * One piece of markup: an element tag, or a declaration (`<!DOCTYPE …>`,
 * `<?xml …?>`). Comments and CDATA sections are skipped by the scanner and
 * never produced, which is the whole point — a `<head>` written inside a
 * comment is text, not an element, and must not attract the injection.
 */
interface MarkupToken {
  readonly kind: "element" | "declaration";
  /** Lower-cased tag name; empty for declarations. */
  readonly name: string;
  readonly closing: boolean;
  readonly selfClosing: boolean;
  /** Index of the opening `<`. */
  readonly start: number;
  /** Index just past the closing `>`. */
  readonly end: number;
}

/** Index just past the `>` that ends a tag, ignoring `>` inside quoted values. */
function endOfTag(source: string, from: number): number {
  let quote: string | null = null;
  for (let i = from; i < source.length; i++) {
    const char = source[i];
    if (quote !== null) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === ">") return i + 1;
  }
  return source.length;
}

const NAME_CHAR = /[A-Za-z0-9:_.-]/;

/**
 * Walk `source` yielding element tags and declarations in document order.
 *
 * Deliberately tiny and deliberately *not* a parser: it exists so the anchor
 * search below cannot be fooled by `<head>` appearing somewhere a parser would
 * never treat as an element — inside a comment, inside CDATA, or inside a
 * quoted attribute value. Everything it gets wrong is caught by the DOMParser
 * check in {@link injectContentSecurityPolicy}, which is the actual guarantee.
 */
function* scanMarkup(source: string): Generator<MarkupToken> {
  let index = 0;
  while (index < source.length) {
    const lt = source.indexOf("<", index);
    if (lt < 0) return;

    if (source.startsWith("<!--", lt)) {
      const close = source.indexOf("-->", lt + 4);
      index = close < 0 ? source.length : close + 3;
      continue;
    }
    if (source.startsWith("<![CDATA[", lt)) {
      const close = source.indexOf("]]>", lt + 9);
      index = close < 0 ? source.length : close + 3;
      continue;
    }
    if (source.startsWith("<!", lt) || source.startsWith("<?", lt)) {
      const end = endOfTag(source, lt + 2);
      yield {
        kind: "declaration",
        name: "",
        closing: false,
        selfClosing: false,
        start: lt,
        end,
      };
      index = end;
      continue;
    }

    const closing = source[lt + 1] === "/";
    let cursor = lt + (closing ? 2 : 1);
    const nameStart = cursor;
    while (cursor < source.length && NAME_CHAR.test(source[cursor] as string)) {
      cursor++;
    }
    if (cursor === nameStart) {
      // `<` that starts no tag (stray text). Skip just the `<`.
      index = lt + 1;
      continue;
    }
    const end = endOfTag(source, cursor);
    yield {
      kind: "element",
      name: source.slice(nameStart, cursor).toLowerCase(),
      closing,
      selfClosing: /\/\s*$/.test(source.slice(cursor, end - 1)),
      start: lt,
      end,
    };
    index = end;
  }
}

/** Where the meta goes, decided from the anchored scan. */
type PolicyAnchor =
  /** Immediately after a real `<head …>` open tag. */
  | { readonly kind: "in-head"; readonly at: number }
  /** A real but self-closing `<head …/>`, which has to be expanded first. */
  | {
      readonly kind: "expand-head";
      readonly start: number;
      readonly end: number;
      readonly attributes: string;
    }
  /** No usable `<head>`; HTML's implied-head hoisting is the fallback. */
  | { readonly kind: "no-head"; readonly at: number };

/**
 * Find the `<head>` that follows `<html>` and precedes `<body>`.
 *
 * Anchoring matters: an unanchored search matches a `<head/>` a hostile book
 * puts in its `<body>`, and an `http-equiv` CSP that is not a child of `<head>`
 * is ignored by the HTML spec — so a policy injected into the wrong place is no
 * policy at all.
 */
function locateHead(source: string): PolicyAnchor {
  let htmlEnd = -1;
  let declarationEnd = 0;

  for (const token of scanMarkup(source)) {
    if (token.kind === "declaration") {
      if (htmlEnd < 0) declarationEnd = token.end;
      continue;
    }
    if (token.closing) continue;
    if (token.name === "html") {
      if (htmlEnd < 0) htmlEnd = token.end;
      continue;
    }
    // Anything at or past <body> is too late to be the document's head.
    if (token.name === "body") break;
    if (token.name === "head" && htmlEnd >= 0) {
      if (!token.selfClosing) return { kind: "in-head", at: token.end };
      const inner = source.slice(
        token.start + 1 + token.name.length,
        token.end - 1,
      );
      return {
        kind: "expand-head",
        start: token.start,
        end: token.end,
        attributes: inner.replace(/\/\s*$/, ""),
      };
    }
  }

  // After `<html>` when there is one, otherwise after any doctype/XML
  // declaration — never in front of a doctype, which would flip HTML into
  // quirks mode.
  return { kind: "no-head", at: htmlEnd >= 0 ? htmlEnd : declarationEnd };
}

/** Media type without parameters, lower-cased. */
function baseMediaType(mediaType: string): string {
  return mediaType.split(";")[0]?.trim().toLowerCase() ?? "";
}

/**
 * The `Content-Type` a guarded document must be republished under.
 *
 * The charset is not decoration. {@link injectContentSecurityPolicy} verifies
 * the policy against a *string*, but the iframe parses *bytes*, and the encoding
 * the parser picks is decided in this order: BOM, then transport metadata, then
 * a prescan of the document for `<meta charset>` / an XML `encoding=`. Without a
 * charset on the blob, step three hands the choice back to the book: a document
 * declaring `utf-16` makes the browser re-decode our ASCII `<meta>` into
 * half-width nonsense — the policy verifies, then evaporates. Pinning `utf-8`
 * fills the transport slot, which outranks anything in the document, and it is
 * simply true: `Blob` encodes the string it is given as UTF-8.
 *
 * Any charset the source declared is dropped rather than carried over, for the
 * same reason — it describes bytes we no longer have.
 */
export function guardedContentType(mediaType: string): string {
  const base = baseMediaType(mediaType);
  return `${base === "" ? "application/xhtml+xml" : base};charset=utf-8`;
}

/**
 * True when a `<!DOCTYPE …>` starting at `from` opens an internal subset.
 *
 * Quote-aware so a `[` inside a public/system identifier is not mistaken for
 * one.
 */
function opensInternalSubset(source: string, from: number): boolean {
  let quote: string | null = null;
  for (let i = from; i < source.length; i++) {
    const char = source[i];
    if (quote !== null) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === "[") return true;
    if (char === ">") return false;
  }
  return false;
}

const DOCTYPE_PREFIX = "<!doctype";

/**
 * Refuse a content document whose doctype carries an internal DTD subset.
 *
 * `<!ENTITY` declarations live in that subset and nowhere else, and they are how
 * a few hundred bytes of markup become gigabytes of expansion (billion laughs).
 * Both parsers that see this string are exposed: the host-side `DOMParser` that
 * verifies the injection, and the iframe that renders it. The connectors package
 * rejects DOCTYPEs outright in OPDS feeds (§10.1, M1-8 F11), which it can afford
 * to — Atom has no legitimate doctype. Book XHTML does: `<!DOCTYPE html>` is
 * ubiquitous and EPUB 2 content still carries the XHTML 1.1 public identifier.
 * So the subset, not the doctype, is what is refused here.
 *
 * @throws {EngineError} when a doctype opens an internal subset.
 */
export function assertNoInternalSubset(source: string): void {
  for (const token of scanMarkup(source)) {
    // A doctype may only precede the root element; once one starts, stop.
    if (token.kind === "element") return;
    const isDoctype = source
      .slice(token.start, token.start + DOCTYPE_PREFIX.length)
      .toLowerCase()
      .startsWith(DOCTYPE_PREFIX);
    if (!isDoctype) continue;
    if (opensInternalSubset(source, token.start + DOCTYPE_PREFIX.length)) {
      throw new EngineError(
        "SPEC §10.1: content document declares an internal DTD subset " +
          "(entity-expansion vector); refusing to load this section",
      );
    }
    return;
  }
}

/**
 * Prove that the document a parser builds from `guarded` really does carry the
 * policy as the **first element child of `<head>`**.
 *
 * This is the load-bearing half of the fix: string surgery over untrusted
 * markup can always be wrong, so the result is parsed and checked rather than
 * trusted. Anything short of "our meta, first in head, with exactly this
 * policy" throws, and the section fails closed.
 *
 * The parse is throwaway — nothing from it is inserted anywhere, and
 * `DOMParser` is neither `innerHTML` nor `eval` (SPEC §10.1).
 */
function assertPolicyIsFirstHeadChild(
  guarded: string,
  type: string,
  policy: string,
): void {
  const parser = globalThis.DOMParser;
  if (typeof parser !== "function") {
    throw new EngineError(
      "SPEC §5.2: cannot verify CSP placement without DOMParser; " +
        "refusing to load content unverified",
    );
  }

  let parsed: Document;
  try {
    parsed = new parser().parseFromString(
      guarded,
      (XML_MEDIA_TYPES.has(type)
        ? type
        : "text/html") as DOMParserSupportedType,
    );
  } catch (cause) {
    throw new EngineError(
      "SPEC §5.2: CSP-guarded content did not parse; refusing to load it",
      { cause },
    );
  }

  if (parsed.querySelector("parsererror") !== null) {
    throw new EngineError(
      "SPEC §5.2: CSP-guarded content is not well-formed; refusing to load it",
    );
  }

  const head = parsed.head ?? parsed.querySelector("head");
  const first = head?.firstElementChild;
  const ok =
    first !== null &&
    first !== undefined &&
    first.localName.toLowerCase() === "meta" &&
    first.getAttribute("http-equiv")?.toLowerCase() === CSP_HTTP_EQUIV &&
    first.getAttribute("content") === policy;

  if (!ok) {
    throw new EngineError(
      "SPEC §5.2: injected CSP is not the first child of <head> in the parsed " +
        "document (an http-equiv CSP outside <head> is ignored); refusing to " +
        "load this section",
    );
  }
}

/**
 * Insert the CSP `<meta>` as the first thing in `<head>` of a content document,
 * so it is in force before the parser reaches any resource reference.
 *
 * Works on the serialised source, not on a parsed DOM: an XHTML round-trip
 * through DOMParser/XMLSerializer would perturb the node structure CFIs are
 * built from, and re-serialising book markup in the host context is exactly
 * what SPEC §10.1 tells us not to get creative with. The placement is still
 * *verified* against a parse ({@link assertPolicyIsFirstHeadChild}) — the
 * string that goes to the iframe is the one this function returns, and the
 * parse only decides whether it may be returned at all.
 *
 * @throws {EngineError} when the document declares an internal DTD subset, or
 * when the policy cannot be proven to land as the first child of `<head>` —
 * including XML documents with no `<head>` at all (SVG spine items).
 * Fail-closed: the section is refused, never rendered unguarded.
 */
export function injectContentSecurityPolicy(
  source: string,
  mediaType: string,
  policy: string,
): string {
  assertNoInternalSubset(source);
  const meta = metaTag(policy);
  const type = baseMediaType(mediaType);
  const anchor = locateHead(source);

  let guarded: string;
  if (anchor.kind === "in-head") {
    guarded = source.slice(0, anchor.at) + meta + source.slice(anchor.at);
  } else if (anchor.kind === "expand-head") {
    guarded =
      source.slice(0, anchor.start) +
      `<head${anchor.attributes}>${meta}</head>` +
      source.slice(anchor.end);
  } else {
    if (XML_MEDIA_TYPES.has(type)) {
      throw new EngineError(
        `cannot inject CSP into ${type} document without a <head> element ` +
          "(SPEC §5.2: content is refused rather than rendered unprotected)",
      );
    }
    // HTML parsing is lenient: a leading <meta> is hoisted into the implied
    // <head>. This is the path CBZ pages take (foliate's comic-book.js emits a
    // bare `<body><img>`).
    guarded = source.slice(0, anchor.at) + meta + source.slice(anchor.at);
  }

  assertPolicyIsFirstHeadChild(guarded, type, policy);
  return guarded;
}
