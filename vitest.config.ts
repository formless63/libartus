import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/*/src/**/*.test.{ts,tsx}",
      "packages/*/test/**/*.test.{ts,tsx}",
      "apps/*/src/**/*.test.{ts,tsx}",
    ],
    // Browser-mode suites need a real browser and their own config; `pnpm
    // test:browser` runs them (see vitest.browser.config.ts).
    exclude: ["**/node_modules/**", "**/dist/**", "packages/*/test/browser/**"],
    passWithNoTests: true,
  },
});
