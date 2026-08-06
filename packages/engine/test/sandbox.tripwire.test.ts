/**
 * SPEC §5.2 tripwire (normative — the build fails on drift).
 *
 * Asserts the three things the sandbox invariant reduces to:
 *  1. the sandbox attribute a content iframe ends up with is *exactly*
 *     `allow-same-origin`, however foliate-js tries to set it;
 *  2. the CSP injected into every content document is exactly the expected
 *     policy, in both the default and the `allowRemoteResources` shape;
 *  3. both are actually wired into `FoliateHost.open()`/`attach()`.
 *
 * jsdom has no layout engine and no custom-element upgrade for foliate's
 * renderer, so the *rendered* iframe cannot be produced here. Instead this
 * file pins the layer where the iframe and the CSP are configured, replays
 * foliate's own construction sequence against it, and separately asserts that
 * foliate still builds its iframes the way the guard assumes (so a package
 * upgrade that moves the goalposts fails the build rather than silently
 * escaping the guard). See the OPEN note at the bottom for what still needs a
 * browser runner.
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FoliateHost } from "../src/foliate/foliate-host.js";
import {
  CONTENT_SANDBOX,
  contentSecurityPolicy,
  findUnsandboxedIframes,
  hardenIframe,
  injectContentSecurityPolicy,
  installSandboxGuard,
  isContentSandbox,
  isSandboxGuarded,
  LOCAL_ONLY_CSP,
  REMOTE_ALLOWED_CSP,
  toGuardedContentUrl,
} from "../src/sandbox/index.js";
import { type DomHandle, installDom } from "./dom.js";
import {
  CBZ_MIME,
  EPUB_MIME,
  fixtureBytes,
  MINIMAL_EPUB,
  SYNTHETIC_PANELS_CBZ,
} from "./fixtures.js";

/** What foliate-js sets today, and what the guard has to neutralise. */
const FOLIATE_DEFAULT_SANDBOX = "allow-same-origin allow-scripts";

/** SPEC §5.2, spelled out. Changing this string is a spec change. */
const EXPECTED_CSP =
  "default-src 'none'; " +
  "script-src 'none'; " +
  "style-src 'unsafe-inline' blob: data:; " +
  "img-src blob: data:; " +
  "font-src blob: data:; " +
  "media-src blob: data:; " +
  "connect-src 'none'; " +
  "frame-src 'none'; " +
  "object-src 'none'; " +
  "base-uri 'none'; " +
  "form-action 'none'";

/** The per-book opt-in: `https:` on img/media/font, nothing else moves. */
const EXPECTED_CSP_REMOTE =
  "default-src 'none'; " +
  "script-src 'none'; " +
  "style-src 'unsafe-inline' blob: data:; " +
  "img-src blob: data: https:; " +
  "font-src blob: data: https:; " +
  "media-src blob: data: https:; " +
  "connect-src 'none'; " +
  "frame-src 'none'; " +
  "object-src 'none'; " +
  "base-uri 'none'; " +
  "form-action 'none'";

function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy.split(";").map((part) => {
      const [name, ...values] = part.trim().split(/\s+/);
      return [name ?? "", values];
    }),
  );
}

let dom: DomHandle;

beforeAll(() => {
  dom = installDom();
});

afterAll(() => {
  dom.restore();
});

describe("SPEC §5.2 — content iframe sandbox", () => {
  it("is exactly `allow-same-origin`, with allow-scripts absent", () => {
    expect(CONTENT_SANDBOX).toBe("allow-same-origin");
    expect(CONTENT_SANDBOX.split(/\s+/)).toEqual(["allow-same-origin"]);
    expect(isContentSandbox("allow-same-origin")).toBe(true);
    expect(isContentSandbox(FOLIATE_DEFAULT_SANDBOX)).toBe(false);
    expect(isContentSandbox("allow-same-origin allow-forms")).toBe(false);
    expect(isContentSandbox(null)).toBe(false);
  });

  it("survives foliate-js's own construction sequence", () => {
    const release = installSandboxGuard(dom.document);
    try {
      // Verbatim paginator.js:203/234 and fixed-layout.js:78/87.
      const iframe = dom.document.createElement("iframe");
      iframe.setAttribute("sandbox", FOLIATE_DEFAULT_SANDBOX);
      iframe.setAttribute("scrolling", "no");

      expect(iframe.getAttribute("sandbox")).toBe(CONTENT_SANDBOX);
    } finally {
      release();
    }
  });

  it("cannot be loosened afterwards, by any route", () => {
    const release = installSandboxGuard(dom.document);
    try {
      const iframe = dom.document.createElement("iframe");

      iframe.setAttribute("sandbox", "allow-scripts");
      expect(iframe.getAttribute("sandbox")).toBe(CONTENT_SANDBOX);

      iframe.removeAttribute("sandbox");
      expect(iframe.getAttribute("sandbox")).toBe(CONTENT_SANDBOX);

      // A write that bypasses the lock entirely — `iframe.sandbox.add(…)`, or
      // the native method off the prototype — is re-asserted at navigation
      // time, which is when the sandboxing flags are actually snapshotted.
      dom.window.Element.prototype.setAttribute.call(
        iframe,
        "sandbox",
        FOLIATE_DEFAULT_SANDBOX,
      );
      expect(iframe.getAttribute("sandbox")).toBe(FOLIATE_DEFAULT_SANDBOX);
      iframe.src = "blob:nodedata:not-a-real-url";
      expect(iframe.getAttribute("sandbox")).toBe(CONTENT_SANDBOX);

      // And the lock itself is not removable.
      expect(() => {
        Object.defineProperty(iframe, "setAttribute", { value: () => {} });
      }).toThrow(TypeError);
    } finally {
      release();
    }
  });

  it("leaves every other element alone", () => {
    const release = installSandboxGuard(dom.document);
    try {
      const div = dom.document.createElement("div");
      div.setAttribute("sandbox", "whatever");
      expect(div.getAttribute("sandbox")).toBe("whatever");
      expect(dom.document.createElement("foliate-view").localName).toBe(
        "foliate-view",
      );
    } finally {
      release();
    }
  });

  it("is reference-counted and fully removed on release", () => {
    expect(isSandboxGuarded(dom.document)).toBe(false);
    const first = installSandboxGuard(dom.document);
    const second = installSandboxGuard(dom.document);
    first();
    expect(isSandboxGuarded(dom.document)).toBe(true);
    second();
    second(); // idempotent
    expect(isSandboxGuarded(dom.document)).toBe(false);

    const unguarded = dom.document.createElement("iframe");
    unguarded.setAttribute("sandbox", FOLIATE_DEFAULT_SANDBOX);
    expect(unguarded.getAttribute("sandbox")).toBe(FOLIATE_DEFAULT_SANDBOX);

    // Retro-fitting one still works (audit path).
    hardenIframe(unguarded);
    expect(unguarded.getAttribute("sandbox")).toBe(CONTENT_SANDBOX);
  });

  it("audits a subtree for non-compliant iframes", () => {
    const root = dom.document.createElement("div");
    const bad = dom.document.createElement("iframe");
    bad.setAttribute("sandbox", FOLIATE_DEFAULT_SANDBOX);
    root.append(bad);

    expect(findUnsandboxedIframes(root)).toEqual([bad]);
    hardenIframe(bad);
    expect(findUnsandboxedIframes(root)).toEqual([]);
  });
});

describe("SPEC §5.2 — injected content security policy", () => {
  it("matches the expected policy string exactly", () => {
    expect(LOCAL_ONLY_CSP).toBe(EXPECTED_CSP);
    expect(contentSecurityPolicy()).toBe(EXPECTED_CSP);
    expect(contentSecurityPolicy({ allowRemoteResources: false })).toBe(
      EXPECTED_CSP,
    );
  });

  it("holds the invariants the string is shorthand for", () => {
    const policy = directives(LOCAL_ONLY_CSP);

    expect(policy.get("default-src")).toEqual(["'none'"]);
    expect(policy.get("script-src")).toEqual(["'none'"]);
    expect(policy.get("connect-src")).toEqual(["'none'"]);
    expect(policy.get("frame-src")).toEqual(["'none'"]);
    expect(policy.get("object-src")).toEqual(["'none'"]);
    for (const name of ["img-src", "font-src", "media-src"]) {
      expect(policy.get(name)).toEqual(["blob:", "data:"]);
    }
    expect(policy.get("style-src")).toEqual([
      "'unsafe-inline'",
      "blob:",
      "data:",
    ]);
    // No network scheme anywhere without the opt-in.
    expect(LOCAL_ONLY_CSP).not.toMatch(/https?:/);
    expect(LOCAL_ONLY_CSP).not.toContain("*");
    expect(LOCAL_ONLY_CSP).not.toContain('"');
  });

  it("relaxes only img/media/font, to https:, under the per-book opt-in", () => {
    expect(REMOTE_ALLOWED_CSP).toBe(EXPECTED_CSP_REMOTE);
    expect(contentSecurityPolicy({ allowRemoteResources: true })).toBe(
      EXPECTED_CSP_REMOTE,
    );

    const relaxed = directives(REMOTE_ALLOWED_CSP);
    for (const name of ["img-src", "font-src", "media-src"]) {
      expect(relaxed.get(name)).toEqual(["blob:", "data:", "https:"]);
    }
    for (const [name, values] of relaxed) {
      if (["img-src", "font-src", "media-src"].includes(name)) continue;
      expect(values).not.toContain("https:");
    }
    expect(REMOTE_ALLOWED_CSP).not.toContain("http:");
  });

  it("injects the meta as the first thing in <head>", () => {
    const xhtml =
      '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title>' +
      '<link rel="stylesheet" href="blob:x"/></head><body><p>hi</p></body></html>';

    const guarded = injectContentSecurityPolicy(
      xhtml,
      "application/xhtml+xml",
      LOCAL_ONLY_CSP,
    );

    expect(guarded).toContain(
      `<head><meta http-equiv="Content-Security-Policy" content="${EXPECTED_CSP}"/>`,
    );
    expect(guarded.indexOf("Content-Security-Policy")).toBeLessThan(
      guarded.indexOf("stylesheet"),
    );
    // Self-closing, so the XHTML stays well-formed.
    const parsed = new dom.window.DOMParser().parseFromString(
      guarded,
      "application/xhtml+xml",
    );
    expect(parsed.querySelector("parsererror")).toBeNull();
    expect(
      parsed
        .querySelector('meta[http-equiv="Content-Security-Policy"]')
        ?.getAttribute("content"),
    ).toBe(EXPECTED_CSP);
  });

  it("handles a self-closing head and an attributed head", () => {
    expect(
      injectContentSecurityPolicy(
        "<html><head/><body/></html>",
        "text/html",
        "x",
      ),
    ).toContain(
      '<head><meta http-equiv="Content-Security-Policy" content="x"/></head>',
    );
    expect(
      injectContentSecurityPolicy(
        '<html><head profile="p"><title/></head></html>',
        "text/html",
        "x",
      ),
    ).toContain('<head profile="p"><meta http-equiv="Content-Security-Policy"');
  });

  it("covers headless HTML, which is what CBZ pages are", () => {
    // foliate's comic-book.js emits exactly this.
    const page = '<body style="margin: 0"><img src="blob:nodedata:abc">';

    const guarded = injectContentSecurityPolicy(
      page,
      "text/html",
      LOCAL_ONLY_CSP,
    );

    expect(guarded.startsWith("<meta http-equiv=")).toBe(true);
    const parsed = new dom.window.DOMParser().parseFromString(
      guarded,
      "text/html",
    );
    expect(
      parsed.head.querySelector('meta[http-equiv="Content-Security-Policy"]'),
    ).not.toBeNull();
  });

  it("fails closed on XML documents that cannot carry a meta", () => {
    expect(() =>
      injectContentSecurityPolicy(
        '<svg xmlns="http://www.w3.org/2000/svg"><image href="blob:x"/></svg>',
        "image/svg+xml",
        LOCAL_ONLY_CSP,
      ),
    ).toThrowError(/cannot inject CSP/);
  });
});

describe("SPEC §5.2 — blob-only delivery", () => {
  it("refuses any content URL that is not blob:", async () => {
    await expect(
      toGuardedContentUrl("https://example.test/ch1.xhtml", LOCAL_ONLY_CSP),
    ).rejects.toThrowError(/must reach the iframe as a blob: URL/);
    await expect(
      toGuardedContentUrl("/OEBPS/ch1.xhtml", LOCAL_ONLY_CSP),
    ).rejects.toThrowError(/must reach the iframe as a blob: URL/);
    await expect(
      toGuardedContentUrl("data:text/html,<p>x", LOCAL_ONLY_CSP),
    ).rejects.toThrowError(/must reach the iframe as a blob: URL/);
  });

  it("republishes a guarded document as a fresh blob: URL", async () => {
    const source = URL.createObjectURL(
      new Blob(["<html><head></head><body>hi</body></html>"], {
        type: "text/html",
      }),
    );

    const guarded = await toGuardedContentUrl(source, LOCAL_ONLY_CSP);

    expect(guarded.startsWith("blob:")).toBe(true);
    expect(guarded).not.toBe(source);
    expect(await (await fetch(guarded)).text()).toContain(EXPECTED_CSP);
    URL.revokeObjectURL(source);
    URL.revokeObjectURL(guarded);
  });
});

describe("SPEC §5.2 — wired into FoliateHost", () => {
  it("open() puts the policy on every section of a real EPUB", async () => {
    const host = new FoliateHost({ mime: EPUB_MIME });
    await host.open(await fixtureBytes(MINIMAL_EPUB));

    const sections = host.book?.sections ?? [];
    expect(sections.length).toBe(2);
    for (const section of sections) {
      const url = await section.load?.();
      expect(url?.startsWith("blob:")).toBe(true);
      const text = await (await fetch(url ?? "")).text();
      expect(text).toContain(
        `<meta http-equiv="Content-Security-Policy" content="${EXPECTED_CSP}"/>`,
      );
      expect(text).not.toContain(FOLIATE_DEFAULT_SANDBOX);
    }
    await host.close();
  });

  it("open() puts the policy on CBZ pages too", async () => {
    const host = new FoliateHost({ mime: CBZ_MIME });
    await host.open(await fixtureBytes(SYNTHETIC_PANELS_CBZ));

    const url = await host.book?.sections[0]?.load?.();
    const text = await (await fetch(url ?? "")).text();

    expect(url?.startsWith("blob:")).toBe(true);
    expect(text).toContain(
      `<meta http-equiv="Content-Security-Policy" content="${EXPECTED_CSP}"/>`,
    );
    // The page image is still delivered as a blob, which the policy permits.
    expect(text).toMatch(/<img src="blob:/);
    await host.close();
  });

  it("carries the per-book opt-in through to the injected policy", async () => {
    const host = new FoliateHost({
      mime: EPUB_MIME,
      allowRemoteResources: true,
    });
    await host.open(await fixtureBytes(MINIMAL_EPUB));

    const url = await host.book?.sections[0]?.load?.();
    const text = await (await fetch(url ?? "")).text();

    expect(text).toContain(`content="${EXPECTED_CSP_REMOTE}"`);
    await host.close();
  });

  it("close() restores foliate's own loaders", async () => {
    const host = new FoliateHost({ mime: EPUB_MIME });
    await host.open(await fixtureBytes(MINIMAL_EPUB));
    const section = host.book?.sections[0];
    const guardedLoad = section?.load;
    await host.close();

    expect(section?.load).not.toBe(guardedLoad);
  });

  it("attach() owns iframe creation before it can be raced", async () => {
    const host = new FoliateHost({ mime: EPUB_MIME });
    await host.open(await fixtureBytes(MINIMAL_EPUB));
    const container = dom.document.createElement("div");
    dom.document.body.append(container);
    expect(isSandboxGuarded(dom.document)).toBe(false);

    // No `await` between these two statements: the guard has to be in place
    // synchronously, before foliate's renderer can create anything.
    const attaching = host.attach(container).catch(() => undefined);
    expect(isSandboxGuarded(dom.document)).toBe(true);
    const iframe = dom.document.createElement("iframe");
    iframe.setAttribute("sandbox", FOLIATE_DEFAULT_SANDBOX);
    expect(iframe.getAttribute("sandbox")).toBe(CONTENT_SANDBOX);

    await attaching;
    await host.close();

    expect(isSandboxGuarded(dom.document)).toBe(false);
    expect(findUnsandboxedIframes(container)).toEqual([]);
    container.remove();
  });
});

describe("SPEC §5.2 — foliate-js still builds iframes the way the guard assumes", () => {
  const require_ = createRequire(import.meta.url);
  const sources = ["paginator.js", "fixed-layout.js"].map(
    (name) =>
      [
        name,
        readFileSync(require_.resolve(`foliate-js/${name}`), "utf8"),
      ] as const,
  );

  it.each(sources)(
    "%s creates its iframe through document.createElement",
    (_name, source) => {
      expect(source).toMatch(/createElement\(\s*['"]iframe['"]\s*\)/);
      // An iframe built from markup would never pass through createElement.
      expect(source).not.toMatch(/<iframe/i);
      expect(source).not.toMatch(/\.sandbox\s*=/);
      expect(source).not.toMatch(/importNode|adoptNode|cloneNode/);
    },
  );

  it.each(sources)(
    "%s sets only the sandbox value we neutralise",
    (_name, source) => {
      const set = [
        ...source.matchAll(
          /setAttribute\(\s*['"]sandbox['"]\s*,\s*['"]([^'"]*)['"]\s*\)/g,
        ),
      ].map((match) => match[1]);

      expect(set.length).toBeGreaterThan(0);
      for (const value of set) expect(value).toBe(FOLIATE_DEFAULT_SANDBOX);
    },
  );

  it("renders into closed shadow roots, which is why no observer is used", () => {
    for (const [, source] of sources) {
      expect(source).toContain("attachShadow({ mode: 'closed' })");
    }
  });
});

/*
 * What this file cannot cover, and where it is covered instead.
 *
 * CLOSED by `test/browser/sandbox.browser.test.ts` (Chromium, `pnpm
 * test:browser`) — jsdom has no layout engine, does not upgrade foliate's
 * custom elements, and parses the CSP `<meta>` without applying it, so all of
 * the following are assertable only in a real browser:
 *  - the *rendered* iframe's sandbox attribute, read back out of foliate's
 *    closed shadow root via `contentDocument.defaultView.frameElement`;
 *  - the CSP being the first head child of the document Chromium actually
 *    parsed (in the live DOM it is second, because foliate prepends a <style>
 *    of its own after load — harmless, since a meta CSP is applied at parse
 *    time and cannot be changed by later DOM moves);
 *  - enforcement: a book carrying inline/external/event-handler/SVG script
 *    executes none of it, and a remote <img> is refused before it becomes a
 *    request (counted at the test server, not inferred from timing).
 *
 * STILL OPEN:
 *  - SVG-spine fixed-layout EPUBs fail closed (no <head> to hold the meta).
 *    Serving content through a service worker with real CSP headers is the fix
 *    if a real book ever hits it.
 *  - Re-publishing a section reads the original through `fetch(blob:…)`, which
 *    the *app page's* own CSP governs. Whatever policy apps/web ships (SPEC
 *    §11.1 already sets COOP/COEP headers) must keep `connect-src blob:`, or
 *    every section load fails closed. It must also permit the pdf.js worker
 *    (`worker-src 'self' blob:`) — see `src/pdf/pdfjs.ts`.
 */
