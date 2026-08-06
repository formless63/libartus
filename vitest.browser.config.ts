import { playwright } from "@vitest/browser-playwright";
import { defineConfig, type Plugin } from "vitest/config";
import {
  CSP_PROBE_COUNT_PATH,
  CSP_PROBE_PATH,
} from "./packages/engine/test/browser/support/csp-probe.js";

/**
 * Counts requests for the URL a canary book's remote `<img>` points at.
 *
 * SPEC §5.2 says a remote load is *refused*, not merely broken, so the engine
 * tests have to distinguish "the CSP blocked it" from "the fetch happened and
 * failed". Chromium records a (zeroed) resource-timing entry either way, so the
 * only unambiguous oracle is the server: if the policy holds, this middleware
 * is never reached.
 */
function cspProbe(): Plugin {
  let hits = 0;
  return {
    name: "endpaper:csp-probe",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = request.url ?? "";
        if (url.startsWith(CSP_PROBE_PATH)) {
          hits += 1;
          response.statusCode = 404;
          response.end();
          return;
        }
        if (url.startsWith(CSP_PROBE_COUNT_PATH)) {
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({ hits }));
          return;
        }
        next();
      });
    },
  };
}

/**
 * Browser-mode runner for the engine's render layer (SPEC §13 M1-9).
 *
 * Kept out of `vitest.config.ts` on purpose: the jsdom/node suites are the fast
 * inner loop and must stay runnable without a browser binary. `pnpm check` runs
 * both, in sequence (`pnpm test && pnpm test:browser`).
 *
 * Root stays the repo root so `fixtures/` (read-only, SPEC §12) is inside Vite's
 * served tree and can be imported with `?url`.
 */
export default defineConfig({
  plugins: [cspProbe()],
  test: {
    include: ["packages/engine/test/browser/**/*.test.ts"],
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      provider: playwright(),
      instances: [{ browser: "chromium" }],
    },
  },
});
