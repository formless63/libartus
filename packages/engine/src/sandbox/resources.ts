/**
 * SPEC §5.2 content delivery: every section a renderer loads is re-wrapped so
 * it carries the CSP `<meta>`, and anything that is not a `blob:` URL is
 * refused outright.
 *
 * foliate-js already rewrites a section's own sub-resources to `blob:` URLs
 * before handing us a `blob:` document URL, so this layer's job is to (a) prove
 * that on every load rather than assume it, and (b) put the policy in front of
 * the parser. Sub-resources that slip through the rewrite (an absolute
 * `https://…` image in the markup, say) are then blocked by the CSP itself —
 * that is what makes "blob: only" enforceable rather than aspirational.
 */

import type { FoliateBook } from "foliate-js/view.js";
import { EngineError } from "../errors.js";
import {
  assertNoInternalSubset,
  type ContentPolicyOptions,
  contentSecurityPolicy,
  guardedContentType,
  injectContentSecurityPolicy,
} from "./policy.js";

const DEFAULT_MEDIA_TYPE = "application/xhtml+xml";

function schemeOf(url: string): string {
  const colon = url.indexOf(":");
  return colon > 0 ? `${url.slice(0, colon)}:` : "(relative)";
}

/**
 * Fetch a foliate-supplied content URL, inject the policy, and re-publish it as
 * a fresh `blob:` URL for the iframe.
 *
 * @throws {EngineError} if the URL is not `blob:`, or the document cannot carry
 * a policy (see {@link injectContentSecurityPolicy}).
 */
export async function toGuardedContentUrl(
  src: string,
  policy: string,
): Promise<string> {
  if (!src.startsWith("blob:")) {
    throw new EngineError(
      `SPEC §5.2: book content must reach the iframe as a blob: URL, ` +
        `refused ${schemeOf(src)}`,
    );
  }
  const response = await fetch(src);
  if (!response.ok) {
    throw new EngineError(
      `failed to read content blob: ${response.status} ${response.statusText}`,
    );
  }
  // One type, used for both halves on purpose: the document is verified as the
  // type it is then published as, charset included. The verification proved the
  // policy is in the *string*; only a declared encoding makes the bytes the
  // iframe parses agree with it (see {@link guardedContentType}).
  const mediaType = guardedContentType(
    response.headers.get("content-type") ?? DEFAULT_MEDIA_TYPE,
  );
  const guarded = injectContentSecurityPolicy(
    await response.text(),
    mediaType,
    policy,
  );
  return URL.createObjectURL(new Blob([guarded], { type: mediaType }));
}

/**
 * Guard the `DOMParser` foliate-js keeps for host-side section parses.
 *
 * `section.createDocument()` — what full-text search walks, and what
 * `getTOCFragment`/footnotes use — parses book XHTML in the **host** context,
 * inside foliate, on a string this package never sees. Wrapping the book's own
 * parser is the only seam that reaches it, and what it adds is the check
 * {@link injectContentSecurityPolicy} applies on the render path: no internal
 * DTD subset, so a spine item cannot spend the host's memory on entity
 * expansion (SPEC §10.1; the same exposure the connectors package closed for
 * OPDS feeds).
 *
 * Best-effort by construction: EPUB and MOBI expose a reusable parser, FB2
 * constructs one per parse and stays uncovered, and the container/OPF/nav
 * parses happen inside `makeBook()` before any of this is installed. The render
 * path is the guarantee; this narrows the host-side gap around it.
 *
 * @returns a disposer, or `null` when the book has no parser to wrap.
 */
function guardBookParser(book: FoliateBook): (() => void) | null {
  const parser = book.parser;
  const parse = parser?.parseFromString;
  if (!parser || typeof parse !== "function") return null;

  const wasOwn = Object.hasOwn(parser, "parseFromString");
  parser.parseFromString = function guardedParse(
    this: DOMParser,
    source: string,
    type: DOMParserSupportedType,
  ): Document {
    assertNoInternalSubset(source);
    return parse.call(this, source, type);
  };

  return () => {
    if (wasOwn) parser.parseFromString = parse;
    else delete (parser as Partial<DOMParser>).parseFromString;
  };
}

/**
 * Wrap every section's `load()`/`unload()` on `book` so renderers can only ever
 * receive policy-carrying `blob:` documents, and its XML parser so host-side
 * section parses get the same DTD guard ({@link guardBookParser}).
 *
 * Applied at `open()` rather than `attach()`: nothing should be able to reach a
 * raw section URL, including code paths that mount a renderer of their own.
 *
 * @returns a disposer that restores foliate's own functions and revokes every
 * URL this guard minted.
 */
export function guardBookResources(
  book: FoliateBook,
  options: ContentPolicyOptions = {},
): () => void {
  const policy = contentSecurityPolicy(options);
  const restore: (() => void)[] = [];

  const releaseParser = guardBookParser(book);
  if (releaseParser) restore.push(releaseParser);

  for (const section of book.sections) {
    const load = section.load;
    if (!load) continue;
    const unload = section.unload;

    // foliate caches per section, so at most one guarded URL is live per
    // section; keep the promise (not the string) so concurrent loads share it.
    let current: { source: string; url: Promise<string> } | null = null;

    const revoke = (): void => {
      const previous = current;
      current = null;
      if (!previous) return;
      void previous.url.then(
        (url) => {
          URL.revokeObjectURL(url);
        },
        () => {
          /* creation already failed; nothing to revoke */
        },
      );
    };

    section.load = async (): Promise<string> => {
      const source = await load.call(section);
      if (current?.source === source) return current.url;
      revoke();
      const guarded = { source, url: toGuardedContentUrl(source, policy) };
      current = guarded;
      return guarded.url;
    };

    section.unload = (): void => {
      revoke();
      unload?.call(section);
    };

    restore.push(() => {
      revoke();
      section.load = load;
      section.unload = unload;
    });
  }

  return () => {
    for (const undo of restore) undo();
    restore.length = 0;
  };
}
