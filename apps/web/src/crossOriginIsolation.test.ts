/**
 * M2-2 — header-presence assertion for the cross-origin-isolation middleware.
 *
 * `opfsExec` (packages/data, sqlocal → OPFS SQLite) only persists when the page
 * is cross-origin isolated, which the browser grants solely for COOP
 * `same-origin` + COEP `require-corp` (SPEC §7.2). This pins the exact pair the
 * Vite dev/preview servers emit, so an accidental relaxation (e.g. dropping
 * COEP — which silently disables `SharedArrayBuffer` and makes sqlocal fall
 * back to an in-memory DB) fails the build here rather than losing user data at
 * runtime. The complementary "reader still works under these headers" half of
 * M2-2 is verified against a real renderer under Playwright with
 * `crossOriginIsolated === true` (see the M2-2 report / apps/web/README.md); it
 * is not reproducible in the vitest browser env, whose tester runs in an
 * embedded frame that never receives the headers.
 */

import { describe, expect, it } from "vitest";
import {
  applyCrossOriginIsolation,
  COEP_HEADER,
  COEP_VALUE,
  COOP_HEADER,
  COOP_VALUE,
} from "./lib/crossOriginIsolation.js";

describe("cross-origin isolation headers (SPEC §7.2)", () => {
  it("sends exactly COOP same-origin + COEP require-corp", () => {
    const headers = new Map<string, string>();
    applyCrossOriginIsolation({
      setHeader: (name, value) => headers.set(name, value),
    });

    expect(headers.get(COOP_HEADER)).toBe("same-origin");
    expect(headers.get(COEP_HEADER)).toBe("require-corp");
    // The pair the browser requires for `crossOriginIsolated === true`.
    expect(headers.size).toBe(2);
  });

  it("keeps the header names/values as the constants the module exports", () => {
    // Guards against a typo drifting the constants away from the wire names.
    expect(COOP_HEADER).toBe("Cross-Origin-Opener-Policy");
    expect(COEP_HEADER).toBe("Cross-Origin-Embedder-Policy");
    expect(COOP_VALUE).toBe("same-origin");
    expect(COEP_VALUE).toBe("require-corp");
  });
});
