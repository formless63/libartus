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
  type ContentPolicyOptions,
  contentSecurityPolicy,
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
  const mediaType = response.headers.get("content-type") ?? DEFAULT_MEDIA_TYPE;
  const guarded = injectContentSecurityPolicy(
    await response.text(),
    mediaType,
    policy,
  );
  return URL.createObjectURL(new Blob([guarded], { type: mediaType }));
}

/**
 * Wrap every section's `load()`/`unload()` on `book` so renderers can only ever
 * receive policy-carrying `blob:` documents.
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
