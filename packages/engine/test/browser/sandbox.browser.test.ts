/**
 * M1-9 — the SPEC §5.2 tripwire, against a *rendered* iframe.
 *
 * `test/sandbox.tripwire.test.ts` pins the configuration layer under jsdom:
 * the policy strings, the guard's behaviour when foliate's construction
 * sequence is replayed by hand, and a drift check on foliate itself. What it
 * cannot do is prove any of it survives a real renderer, or that the CSP does
 * anything at all — jsdom parses the `<meta>` and ignores it.
 *
 * This file closes that gap. Everything asserted here is read off content that
 * Chromium actually loaded, parsed and laid out:
 *
 *  1. the content iframe — created inside foliate's *closed* shadow root, so
 *     reached back through `contentDocument.defaultView.frameElement` — carries
 *     `sandbox="allow-same-origin"` and nothing else;
 *  2. the injected CSP is in the document the browser parsed, ahead of anything
 *     the book wrote;
 *  3. script does not run, by any route a book can reach for;
 *  4. a remote image is refused before it becomes a network request.
 */

import { describe, expect, it } from "vitest";
import { FoliateHost } from "../../src/foliate/foliate-host.js";
import {
  CONTENT_SANDBOX,
  isContentSandbox,
  LOCAL_ONLY_CSP,
  REMOTE_ALLOWED_CSP,
} from "../../src/sandbox/index.js";
import { CSP_PROBE_COUNT_PATH } from "./support/csp-probe.js";
import {
  CANARY_GLOBAL,
  decoyHeadEpub,
  headlessChapterEpub,
  remoteImageEpub,
  remoteImageUrl,
  scriptCanaryEpub,
} from "./support/epub.js";
import { EPUB_MIME, minimalEpubBytes } from "./support/fixtures.js";
import {
  contentFrame,
  openReader,
  requireContentDocument,
} from "./support/reader.js";

const CSP_SELECTOR = 'meta[http-equiv="Content-Security-Policy"]';

/** The content window, typed as the separate realm it is. */
function contentWindow(doc: Document): Window & typeof globalThis {
  const view = doc.defaultView;
  if (!view) throw new Error("content document has no window");
  return view as Window & typeof globalThis;
}

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** How many times the test server has been asked for the probe image. */
async function probeHits(): Promise<number> {
  const response = await fetch(CSP_PROBE_COUNT_PATH);
  const body = (await response.json()) as { hits: number };
  return body.hits;
}

describe("SPEC §5.2 — the rendered content iframe", () => {
  it("carries exactly `allow-same-origin`, inside the closed shadow root", async () => {
    const r = await openReader(await minimalEpubBytes());
    try {
      const doc = requireContentDocument(r.host);
      const frame = contentFrame(doc);

      // The renderer really did hide it from us; this is why no MutationObserver
      // approach was ever viable (see src/sandbox/iframe-guard.ts).
      expect(frame.getRootNode()).not.toBe(document);
      expect(document.querySelector("iframe")).toBeNull();

      expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
      expect(frame.getAttribute("sandbox")).toBe(CONTENT_SANDBOX);
      expect([...frame.sandbox]).toEqual(["allow-same-origin"]);
      expect(frame.sandbox.contains("allow-scripts")).toBe(false);
      expect(isContentSandbox(frame.getAttribute("sandbox"))).toBe(true);

      // Same-origin, which is the whole reason `allow-same-origin` is there:
      // foliate paginates by driving this document from the host context.
      expect(doc.URL.startsWith("blob:")).toBe(true);
      expect(contentWindow(doc).origin).toBe(window.origin);
      expect(doc.body.textContent).toContain("[1.1]");
    } finally {
      await r.dispose();
    }
  });

  it("cannot be loosened once it is rendering a book", async () => {
    const r = await openReader(await minimalEpubBytes());
    try {
      const frame = contentFrame(requireContentDocument(r.host));

      frame.setAttribute("sandbox", "allow-same-origin allow-scripts");
      expect(frame.getAttribute("sandbox")).toBe(CONTENT_SANDBOX);

      frame.removeAttribute("sandbox");
      expect(frame.getAttribute("sandbox")).toBe(CONTENT_SANDBOX);

      // The lock itself is not removable.
      expect(() => {
        Object.defineProperty(frame, "setAttribute", { value: () => {} });
      }).toThrow(TypeError);

      // And a raw write is re-asserted when navigation is triggered — which is
      // when the browser actually snapshots the sandboxing flags.
      Element.prototype.setAttribute.call(frame, "sandbox", "allow-scripts");
      frame.src = "blob:http://localhost/never-loaded";
      expect(frame.getAttribute("sandbox")).toBe(CONTENT_SANDBOX);
    } finally {
      await r.dispose();
    }
  });
});

describe("SPEC §5.2 — the CSP in the parsed content document", () => {
  it("is the first head child of the document the browser was given", async () => {
    const r = await openReader(await minimalEpubBytes());
    try {
      const doc = requireContentDocument(r.host);

      // The bytes Chromium parsed, re-read from the same blob: URL it loaded.
      const source = await (await fetch(doc.URL)).text();
      const parsed = new DOMParser().parseFromString(
        source,
        "application/xhtml+xml",
      );
      expect(parsed.querySelector("parsererror")).toBeNull();
      const first = parsed.head.firstElementChild;
      expect(first?.tagName.toLowerCase()).toBe("meta");
      expect(first?.getAttribute("http-equiv")).toBe("Content-Security-Policy");
      expect(first?.getAttribute("content")).toBe(LOCAL_ONLY_CSP);
    } finally {
      await r.dispose();
    }
  });

  it("survives into the live DOM, ahead of everything the book wrote", async () => {
    const r = await openReader(await minimalEpubBytes());
    try {
      const doc = requireContentDocument(r.host);
      const meta = doc.head.querySelector(CSP_SELECTOR);
      expect(meta?.getAttribute("content")).toBe(LOCAL_ONLY_CSP);
      expect(doc.querySelectorAll(CSP_SELECTOR).length).toBe(1);

      // foliate prepends its own <style> to <head> after load (paginator.js's
      // afterLoad), so the meta is no longer literally first in the live DOM.
      // That is harmless — a meta CSP is applied when the document is *parsed*
      // and later DOM moves cannot change it — but it does mean the ordering
      // that matters is "ahead of every book-authored node".
      const children = [...doc.head.children];
      const metaIndex = children.indexOf(meta as Element);
      expect(metaIndex).toBeGreaterThanOrEqual(0);
      for (const before of children.slice(0, metaIndex)) {
        expect(before.tagName.toLowerCase()).toBe("style");
        expect(before.getAttribute("http-equiv")).toBeNull();
      }
      // <title> is the book's first head node, and it comes after.
      expect(
        children.indexOf(doc.head.querySelector("title") as Element),
      ).toBeGreaterThan(metaIndex);
    } finally {
      await r.dispose();
    }
  });

  it("stays first in head for a book that plants decoy heads", async () => {
    const r = await openReader(decoyHeadEpub());
    try {
      const doc = requireContentDocument(r.host);
      const source = await (await fetch(doc.URL)).text();
      const parsed = new DOMParser().parseFromString(
        source,
        "application/xhtml+xml",
      );
      expect(parsed.querySelector("parsererror")).toBeNull();

      const first = parsed.head.firstElementChild;
      expect(first?.tagName.toLowerCase()).toBe("meta");
      expect(first?.getAttribute("content")).toBe(LOCAL_ONLY_CSP);
      expect(parsed.querySelectorAll(CSP_SELECTOR).length).toBe(1);

      // The decoys are still there, untouched, and carry nothing.
      const decoy = parsed.getElementById("d-decoy");
      expect(decoy?.closest("body")).not.toBeNull();
      expect(decoy?.children.length).toBe(0);
      expect(doc.body.textContent).toContain("[1.1] decoy chapter");
    } finally {
      await r.dispose();
    }
  }, 30000);

  it("refuses a section that has no head to hold the policy", async () => {
    const host = new FoliateHost({ mime: EPUB_MIME });
    await host.open(headlessChapterEpub());
    try {
      // The book parses; the *section* is what fails, and it fails before any
      // URL reaches a renderer.
      await expect(host.book?.sections[0]?.load?.()).rejects.toThrowError(
        /cannot inject CSP/,
      );
    } finally {
      await host.close();
    }
  });

  it("carries the per-book remote opt-in into the rendered document", async () => {
    const r = await openReader(await minimalEpubBytes(), {
      allowRemoteResources: true,
    });
    try {
      const doc = requireContentDocument(r.host);
      expect(
        doc.head.querySelector(CSP_SELECTOR)?.getAttribute("content"),
      ).toBe(REMOTE_ALLOWED_CSP);
      // The opt-in never touches script-src.
      expect(REMOTE_ALLOWED_CSP).toContain("script-src 'none'");
    } finally {
      await r.dispose();
    }
  });
});

describe("SPEC §5.2 — book script never executes", () => {
  it("runs none of the routes a hostile book can reach for", async () => {
    const r = await openReader(scriptCanaryEpub());
    try {
      const doc = requireContentDocument(r.host);
      const win = contentWindow(doc) as unknown as Record<string, unknown>;

      // The payloads are really in the rendered document — otherwise this test
      // would pass by accident on a book that never had them.
      expect(doc.querySelectorAll("script").length).toBeGreaterThanOrEqual(2);
      expect(doc.getElementById("c-2")?.getAttribute("onclick")).toContain(
        CANARY_GLOBAL,
      );
      expect(doc.body.textContent).toContain("[1.1] canary chapter");

      // Give every asynchronous route (image error/load handlers, the data:
      // script fetch, SVG load) a chance it must not take.
      doc
        .getElementById("c-2")
        ?.dispatchEvent(
          new (contentWindow(doc).MouseEvent)("click", { bubbles: true }),
        );
      await wait(300);

      expect(win[CANARY_GLOBAL]).toBeUndefined();
      // Nor did it land on the *host* window, which is the outcome that would
      // actually matter (SPEC §10.1).
      expect(
        (window as unknown as Record<string, unknown>)[CANARY_GLOBAL],
      ).toBeUndefined();
    } finally {
      await r.dispose();
    }
  }, 30000);

  it("keeps `allow-scripts` off even for a book that ships scripts", async () => {
    const r = await openReader(scriptCanaryEpub());
    try {
      const frame = contentFrame(requireContentDocument(r.host));
      expect(frame.getAttribute("sandbox")).toBe(CONTENT_SANDBOX);
    } finally {
      await r.dispose();
    }
  });
});

describe("SPEC §5.2 — remote resources are refused, not merely broken", () => {
  it("blocks a remote <img> in book markup before it becomes a request", async () => {
    const url = remoteImageUrl();
    const hitsBefore = await probeHits();
    const r = await openReader(remoteImageEpub(url));
    try {
      const doc = requireContentDocument(r.host);
      const img = doc.getElementById("r-img") as HTMLImageElement;

      // It is the book's own markup, untouched: absolute URLs are not rewritten
      // to blob:, which is exactly why the CSP has to be the control.
      expect(img.getAttribute("src")).toBe(url);
      await wait(300);
      expect(img.naturalWidth).toBe(0);
      expect(img.naturalHeight).toBe(0);

      // …and no request was made. The URL is on the test server's own origin
      // and `vitest.browser.config.ts` counts every hit on it, so a fetch that
      // escaped the policy would be visible here even though it 404s.
      expect(await probeHits()).toBe(hitsBefore);
    } finally {
      await r.dispose();
    }
  }, 30000);

  it("reports the block as a CSP violation against img-src", async () => {
    const r = await openReader(await minimalEpubBytes());
    try {
      const doc = requireContentDocument(r.host);
      const violations: SecurityPolicyViolationEvent[] = [];
      doc.addEventListener("securitypolicyviolation", (event) => {
        violations.push(event as SecurityPolicyViolationEvent);
      });

      const url = remoteImageUrl();
      const img = doc.createElement("img");
      img.src = url;
      doc.body.append(img);
      await wait(400);

      expect(violations.length).toBe(1);
      const violation = violations[0] as SecurityPolicyViolationEvent;
      expect(violation.effectiveDirective).toBe("img-src");
      expect(violation.blockedURI).toBe(url);
      expect(violation.originalPolicy).toBe(LOCAL_ONLY_CSP);
      expect(violation.disposition).toBe("enforce");
      expect(img.naturalWidth).toBe(0);
    } finally {
      await r.dispose();
    }
  });

  it("still refuses connect-src, so a book cannot phone home", async () => {
    const r = await openReader(await minimalEpubBytes());
    try {
      const doc = requireContentDocument(r.host);
      const violations: string[] = [];
      doc.addEventListener("securitypolicyviolation", (event) => {
        violations.push(
          (event as SecurityPolicyViolationEvent).effectiveDirective,
        );
      });

      // Run the fetch *in the content realm*, so the content document's policy
      // is the one that governs it.
      await expect(
        contentWindow(doc).fetch(remoteImageUrl()),
      ).rejects.toThrowError();
      await wait(200);

      expect(violations).toContain("connect-src");
    } finally {
      await r.dispose();
    }
  });
});

describe("SPEC §5.2 — delivery stays blob:-only under a real renderer", () => {
  it("loads every section from a blob: URL, never an app-origin path", async () => {
    const r = await openReader(await minimalEpubBytes());
    try {
      const seen: string[] = [];
      seen.push(requireContentDocument(r.host).URL);

      let relocation = r.last();
      for (
        let turn = 0;
        turn < 40 && relocation.section.current === 0;
        turn++
      ) {
        relocation = await r.turn("next");
      }
      expect(relocation.section.current).toBe(1);
      seen.push(requireContentDocument(r.host).URL);

      expect(seen.length).toBe(2);
      expect(seen[0]).not.toBe(seen[1]);
      for (const url of seen) {
        expect(url.startsWith("blob:")).toBe(true);
        // A blob: URL's inner origin is the app's, which is what makes it
        // same-origin — but it is not an app-origin *path*.
        expect(url).not.toMatch(/\.xhtml($|\?)/);
      }
    } finally {
      await r.dispose();
    }
  }, 30000);

  it("refuses to attach before a book is open", async () => {
    const host = new FoliateHost({ mime: EPUB_MIME });
    const container = document.createElement("div");
    document.body.append(container);
    try {
      await expect(host.attach(container)).rejects.toThrowError();
      expect(container.querySelector("foliate-view")).toBeNull();
      expect(host.contentDocument).toBeNull();
    } finally {
      container.remove();
    }
  });
});
