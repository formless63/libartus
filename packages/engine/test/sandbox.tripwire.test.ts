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
import type { FoliateBook } from "foliate-js/view.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EngineError } from "../src/errors.js";
import { FoliateHost } from "../src/foliate/foliate-host.js";
import {
  CONTENT_SANDBOX,
  contentSecurityPolicy,
  findUnsandboxedIframes,
  guardBookResources,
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

/**
 * M1-8 findings 1 and 4.
 *
 * The injection used to be a pair of unanchored regexes over untrusted book
 * markup, and the only fixtures aimed at it were well-formed — which is exactly
 * why nobody noticed that a book could decide where its own CSP went. A
 * `<head/>` in the body pulled the meta into the body; a `<head>` inside a
 * leading comment pulled it into the comment. Per the HTML spec an `http-equiv`
 * CSP that is not a child of `<head>` is *ignored*, so either one silently
 * disabled the entire policy on the attacker's own book.
 *
 * Every case below is markup a hostile book can ship. Each one must end in one
 * of two states, never a third: the policy is the first child of the real
 * `<head>`, or the section refuses to load.
 */
describe("SPEC §5.2 — CSP injection against hostile markup", () => {
  const META = `<meta http-equiv="Content-Security-Policy" content="${EXPECTED_CSP}"/>`;

  /** Parse a guarded document the way a browser would, and read back the meta. */
  function firstHeadChild(guarded: string, type: string): Element | null {
    const parsed = new dom.window.DOMParser().parseFromString(
      guarded,
      type as DOMParserSupportedType,
    );
    expect(parsed.querySelector("parsererror")).toBeNull();
    return (
      (parsed.head ?? parsed.querySelector("head"))?.firstElementChild ?? null
    );
  }

  /** Assert the policy really is the first thing in the real `<head>`. */
  function expectGuarded(source: string, type: string): string {
    const guarded = injectContentSecurityPolicy(source, type, LOCAL_ONLY_CSP);
    const first = firstHeadChild(guarded, type);
    expect(first?.localName.toLowerCase()).toBe("meta");
    expect(first?.getAttribute("http-equiv")).toBe("Content-Security-Policy");
    expect(first?.getAttribute("content")).toBe(EXPECTED_CSP);
    return guarded;
  }

  it("puts the meta in the real head when the body carries a `<head/>`", () => {
    const guarded = expectGuarded(
      '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title></head>' +
        "<body><p>[1.1]</p><head/><p>tail</p></body></html>",
      "application/xhtml+xml",
    );

    // The decoy is untouched, and the meta is nowhere near it.
    expect(guarded).toContain(`<head>${META}<title>t</title></head>`);
    expect(guarded.indexOf("Content-Security-Policy")).toBeLessThan(
      guarded.indexOf("<body>"),
    );
    expect(guarded.split("Content-Security-Policy").length - 1).toBe(1);
  });

  it("is not fooled by a `<head>` inside a leading comment", () => {
    const guarded = expectGuarded(
      "<!-- <head> a comment that opens a head --> " +
        '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title></head>' +
        "<body><p>[1.1]</p></body></html>",
      "application/xhtml+xml",
    );

    expect(guarded).toContain(`<head>${META}<title>`);
    // Not inside the comment, where it would be inert text.
    expect(guarded.indexOf("Content-Security-Policy")).toBeGreaterThan(
      guarded.indexOf("-->"),
    );
  });

  it("is not fooled by `<head>` inside an attribute value", () => {
    // No real head at all: the tags are text inside a class name.
    const guarded = expectGuarded(
      '<html><body class="<head><title>"><p>[1.1]</p></body></html>',
      "text/html",
    );

    expect(guarded.startsWith(`<html>${META}<body`)).toBe(true);
  });

  it("is not fooled by a `<head>` that only appears after `<body>`", () => {
    expectGuarded("<html><body><head></head></body></html>", "text/html");
  });

  it("is not fooled by a `<head>` inside a CDATA section", () => {
    const guarded = expectGuarded(
      '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title></head>' +
        "<body><p><![CDATA[<head/>]]></p></body></html>",
      "application/xhtml+xml",
    );

    expect(guarded).toContain(`<head>${META}<title>`);
    expect(guarded).toContain("<![CDATA[<head/>]]>");
  });

  it("hoists into the implied head when the document opens with a bare head", () => {
    // No `<html>`, so the `<head>` is not the anchored one; HTML's implied-head
    // hoisting still has to land the meta first.
    expectGuarded(
      "<head><title>t</title></head><body><p>[1.1]</p></body>",
      "text/html",
    );
  });

  it("hoists into the implied head when HTML has no head at all", () => {
    const guarded = expectGuarded(
      "<!DOCTYPE html><body><p>[1.1]</p></body>",
      "text/html",
    );

    // After the doctype, never before it — in front would mean quirks mode.
    expect(guarded.startsWith("<!DOCTYPE html>" + META)).toBe(true);
  });

  it("fails closed when XHTML has no head to hold the policy", () => {
    expect(() =>
      injectContentSecurityPolicy(
        '<html xmlns="http://www.w3.org/1999/xhtml"><body><head/></body></html>',
        "application/xhtml+xml",
        LOCAL_ONLY_CSP,
      ),
    ).toThrowError(/cannot inject CSP/);
  });

  it("fails closed rather than emit a document it cannot verify", () => {
    // A `<head>` the scanner accepts but the parser will not keep there: the
    // XHTML is not well-formed, so nothing can prove where the meta ended up.
    expect(() =>
      injectContentSecurityPolicy(
        '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</head>' +
          "<body/></html>",
        "application/xhtml+xml",
        LOCAL_ONLY_CSP,
      ),
    ).toThrowError(EngineError);
  });

  it("fails closed when there is no parser to verify placement with", () => {
    const parser = globalThis.DOMParser;
    delete (globalThis as { DOMParser?: unknown }).DOMParser;
    try {
      expect(() =>
        injectContentSecurityPolicy(
          "<html><head></head><body/></html>",
          "text/html",
          LOCAL_ONLY_CSP,
        ),
      ).toThrowError(/without DOMParser/);
    } finally {
      globalThis.DOMParser = parser;
    }
  });

  /**
   * The injection is verified against a string; the iframe parses bytes. A
   * document that names its own encoding decides how those bytes are read, and
   * `utf-16` turns our ASCII `<meta>` into CJK-looking noise — the policy passes
   * verification and is then decoded away. The blob's own charset is the fix,
   * and it lives one layer up in `toGuardedContentUrl`; what belongs here is
   * that the string layer refuses to be the thing relied on.
   */
  it("does not let a document redeclare the encoding of the guarded bytes", async () => {
    const source = URL.createObjectURL(
      new Blob(
        [
          "<html><head>" +
            '<meta charset="utf-16le"/>' +
            "<title>t</title></head><body><p>[1.1]</p></body></html>",
        ],
        // No charset, exactly as foliate publishes its sections.
        { type: "application/xhtml+xml" },
      ),
    );

    const guarded = await toGuardedContentUrl(source, LOCAL_ONLY_CSP);
    const republished = await fetch(guarded);

    // The transport charset outranks anything the document says about itself
    // (HTML's encoding sniff: BOM, then transport, then a prescan for <meta>).
    expect(republished.headers.get("content-type")).toBe(
      "application/xhtml+xml;charset=utf-8",
    );
    // And it is not a lie: Blob encoded the string as UTF-8.
    const bytes = new Uint8Array(await republished.arrayBuffer());
    expect(new TextDecoder("utf-8").decode(bytes)).toContain(EXPECTED_CSP);

    URL.revokeObjectURL(source);
    URL.revokeObjectURL(guarded);
  });

  /**
   * SPEC §10.1 asymmetry the re-audit flagged: OPDS feeds reject a DOCTYPE
   * outright (M1-8 F11) while book XHTML — which this package hands to a
   * host-side `DOMParser` and then to the iframe — accepted any DTD at all.
   */
  it("refuses a doctype with an internal subset, and only that", () => {
    const billionLaughs =
      '<?xml version="1.0"?>' +
      "<!DOCTYPE html [" +
      '<!ENTITY a "aaaaaaaaaa">' +
      '<!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">' +
      "]>" +
      '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title></head>' +
      "<body><p>&b;</p></body></html>";

    expect(() =>
      injectContentSecurityPolicy(
        billionLaughs,
        "application/xhtml+xml",
        LOCAL_ONLY_CSP,
      ),
    ).toThrowError(/internal DTD subset/);

    // The doctypes real books carry are untouched: XHTML5 and EPUB 2's public
    // identifier both declare no entities.
    expectGuarded(
      "<!DOCTYPE html>" +
        '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title>' +
        "</head><body><p>[1.1]</p></body></html>",
      "application/xhtml+xml",
    );
    expectGuarded(
      '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" ' +
        '"http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">' +
        '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title>' +
        "</head><body><p>[1.1]</p></body></html>",
      "application/xhtml+xml",
    );
  });

  it("is not fooled by a doctype written inside a comment", () => {
    expectGuarded(
      '<!-- <!DOCTYPE html [<!ENTITY a "x">]> -->' +
        '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title>' +
        "</head><body><p>[1.1]</p></body></html>",
      "application/xhtml+xml",
    );
  });

  /**
   * The render path is not the only place book XHTML meets a parser: foliate's
   * `section.createDocument()` (search, TOC fragments, footnotes) parses it in
   * the host context, on a string this package never handles. Wrapping the
   * book's own parser is the only seam that reaches it.
   */
  it("guards the parser foliate uses for host-side section parses", () => {
    const parser = new dom.window.DOMParser();
    const book = { sections: [], parser } as unknown as FoliateBook;
    const hostile =
      '<!DOCTYPE html [<!ENTITY a "aaaaaaaaaa">]>' +
      '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>&a;</p></body></html>';
    const benign =
      '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>[1.1]</p></body></html>';

    const release = guardBookResources(book);
    try {
      expect(() =>
        parser.parseFromString(hostile, "application/xhtml+xml"),
      ).toThrowError(/internal DTD subset/);
      expect(
        parser
          .parseFromString(benign, "application/xhtml+xml")
          .querySelector("p")?.textContent,
      ).toBe("[1.1]");
    } finally {
      release();
    }

    // Restored on close, prototype method and all.
    expect(Object.hasOwn(parser, "parseFromString")).toBe(false);
  });

  it("refuses the whole section, not just the injection", async () => {
    const hostile = URL.createObjectURL(
      new Blob(
        [
          '<html xmlns="http://www.w3.org/1999/xhtml"><body><head/></body></html>',
        ],
        { type: "application/xhtml+xml" },
      ),
    );

    await expect(
      toGuardedContentUrl(hostile, LOCAL_ONLY_CSP),
    ).rejects.toThrowError(EngineError);
    URL.revokeObjectURL(hostile);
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

  /**
   * The parser guard wraps a field foliate-js is not obliged to expose, so it
   * would degrade to a silent no-op if epub.js stopped keeping one. That is the
   * kind of drift this file exists to fail the build on: assert the seam is
   * really there on a real book, and really guarded while the book is open.
   */
  it("open() guards the parser a real EPUB parses its sections with", async () => {
    const host = new FoliateHost({ mime: EPUB_MIME });
    await host.open(await fixtureBytes(MINIMAL_EPUB));
    const parser = host.book?.parser;

    expect(typeof parser?.parseFromString).toBe("function");
    expect(() =>
      parser?.parseFromString(
        '<!DOCTYPE html [<!ENTITY a "aaaaaaaaaa">]>' +
          '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>&a;</p></body>' +
          "</html>",
        "application/xhtml+xml",
      ),
    ).toThrowError(EngineError);

    await host.close();
    // And handed back intact, so a closed host leaves nothing patched.
    expect(Object.hasOwn(parser as object, "parseFromString")).toBe(false);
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

/**
 * SPEC §10.1, M1-8 finding 2. `toFoliateFile` bounds inflation by replacing the
 * archive's bytes, which only works while the bytes we pass to `makeBook` are
 * the bytes zip.js reads. A foliate upgrade that started fetching or caching
 * the archive elsewhere would slip the guard, so pin the assumption.
 */
describe("SPEC §10.1 — foliate-js still inflates only what we hand it", () => {
  const source = readFileSync(
    createRequire(import.meta.url).resolve("foliate-js/view.js"),
    "utf8",
  );

  it("builds its zip reader straight from makeBook's File", () => {
    expect(source).toMatch(/new ZipReader\(new BlobReader\(file\)\)/);
    expect(source).toMatch(/const loader = await makeZipLoader\(file\)/);
  });

  it("brings no cap of its own, which is why ours has to run first", () => {
    expect(source).not.toMatch(/maxSize|sizeLimit|maxUncompressed|maxEntries/i);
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
 *  - Bounding inflation costs memory: `toFoliateFile` now inflates the whole
 *    archive and re-encodes it stored, so peak use is roughly twice the
 *    uncompressed book rather than foliate's lazy per-section inflate. Fine for
 *    EPUBs, worth measuring for a large CBZ on a phone (M4). A guarded *lazy*
 *    loader built directly on `openArchive` would fix it, at the cost of
 *    reimplementing `makeBook`'s zip dispatch.
 *  - The byte cap fires while an entry is still inflating, but fflate emits a
 *    whole chunk's output at once, so a bomb can transiently allocate up to
 *    `INPUT_CHUNK_BYTES × deflate's 1032:1 ceiling` (~66 MiB) past the cap
 *    before the guard sees it. Bounded, not zero.
 */
