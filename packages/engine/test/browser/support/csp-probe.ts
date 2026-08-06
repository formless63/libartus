/**
 * The one URL a canary book points a "remote" image at, and the counter that
 * proves nothing ever asked for it.
 *
 * Dependency-free on purpose: `vitest.browser.config.ts` imports it to install
 * the counting middleware, and the browser tests import it to build the book
 * and read the count back.
 *
 * A CSP-blocked request *does* still produce a resource-timing entry in
 * Chromium (zeroed), so timing cannot tell "refused" from "fetched". Counting
 * at the server can.
 */

/** Path a canary book's remote `<img>` targets. Served 404, counted always. */
export const CSP_PROBE_PATH = "/__endpaper_csp_probe__.png";

/** Path returning `{"hits": n}` — how many times the probe was requested. */
export const CSP_PROBE_COUNT_PATH = "/__endpaper_csp_probe_count__";
