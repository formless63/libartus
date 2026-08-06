#!/usr/bin/env node
/**
 * Automated 5,000-entry library-grid perf check (M2-12, SPEC §13 M2
 * acceptance: "library virtualized at 5k synthetic entries without jank").
 *
 * Boots a throwaway Vite dev server rooted at `apps/web` (same config as
 * `pnpm dev`, so Tailwind + the React plugin behave identically), opens
 * `perf/harness.html?count=<N>` in headless Chromium via Playwright, and
 * measures:
 *   - initial mount+paint duration (`performance.measure("lib-render")`)
 *   - mounted `[role="gridcell"]` DOM node count, before and after a scroll
 *     (the virtualization invariant SPEC §8/§13 requires)
 *   - a programmatic-scroll frame-timing pass (rAF deltas — the closest a
 *     headless run gets to "no jank"; see apps/web/README.md for what this
 *     does and doesn't stand in for)
 *   - `performance.memory` heap usage where Chromium exposes it
 *
 * Exits non-zero if the virtualization invariant fails. Deliberately NOT
 * wired into `pnpm check` — same reasoning as `vitest.browser.config.ts`
 * being a separate `test:browser` script: this needs a real browser and a
 * dev server, and is slower than the fast inner loop. The durable, always-on
 * half of M2-12 lives in
 * `packages/ui/src/library/LibraryGrid.virtualization.test.tsx`.
 *
 * Usage:
 *   node apps/web/perf/run.mjs [count]     # default count: 5000
 *
 * No new dependency: reuses the repo-root `playwright` and `vite`
 * devDependencies, resolved via Node's normal upward `node_modules` walk.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..");
const bookCount = Number(process.argv[2] ?? "5000");

const FRAME_BUDGET_MS = 1000 / 60; // one 60Hz frame, ~16.67ms
const JANK_THRESHOLD_MS = FRAME_BUDGET_MS * 2; // >2 frames' worth ~ a dropped frame
// Real desktop viewport at ~7 columns × (visible rows + 2×overscan) lands
// around 80-95 in practice; 150 leaves headroom without being loose enough to
// miss a real "windowing broke" regression (which mounts hundreds-to-5000).
const MAX_MOUNTED_CELLS = 150;

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[index];
}

async function main() {
  const server = await createServer({
    root: webRoot,
    configFile: path.join(webRoot, "vite.config.ts"),
    logLevel: "warn",
    server: { port: 0, strictPort: false },
  });
  await server.listen();
  const address = server.httpServer?.address();
  const port = typeof address === "object" && address ? address.port : null;
  if (!port) throw new Error("dev server did not report a port");

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    });
    const consoleErrors = [];
    page.on("pageerror", (err) => consoleErrors.push(String(err)));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    const url = `http://localhost:${port}/perf/harness.html?count=${bookCount}`;
    const navStart = Date.now();
    await page.goto(url, { waitUntil: "load" });
    await page.waitForFunction(() => window.__perfReady === true, undefined, {
      timeout: 15_000,
    });
    const wallClockLoadMs = Date.now() - navStart;

    if (consoleErrors.length > 0) {
      throw new Error(
        `console errors during harness load: ${consoleErrors.join("; ")}`,
      );
    }

    const renderMeasureMs = await page.evaluate(() => {
      const [entry] = performance.getEntriesByName("lib-render");
      return entry ? entry.duration : null;
    });

    const mountedCellsInitial = await page.locator('[role="gridcell"]').count();

    // Programmatic scroll pass, timed with in-page rAF timestamps (avoids
    // polluting frame timing with the Node<->browser CDP round trip). Also
    // samples the mounted-gridcell count on every frame so the invariant is
    // checked across the whole pass (top/middle/bottom), not just the final
    // resting position.
    const { timestamps: frameTimestamps, cellCounts } = await page.evaluate(
      async () => {
        const grid = document.querySelector('[role="grid"]');
        if (!(grid instanceof HTMLElement))
          throw new Error("grid element not found");
        const maxScroll = grid.scrollHeight - grid.clientHeight;
        const steps = 90;
        const timestamps = [];
        const cellCounts = [];
        await new Promise((resolve) => {
          let i = 0;
          function tick(now) {
            timestamps.push(now);
            cellCounts.push(
              document.querySelectorAll('[role="gridcell"]').length,
            );
            i += 1;
            grid.scrollTop = Math.min(maxScroll, (maxScroll / steps) * i);
            if (i < steps) requestAnimationFrame(tick);
            else resolve(undefined);
          }
          requestAnimationFrame(tick);
        });
        return { timestamps, cellCounts };
      },
    );

    const mountedCellsAfterScroll = await page
      .locator('[role="gridcell"]')
      .count();
    const mountedCellsMaxDuringScroll = Math.max(
      ...cellCounts,
      mountedCellsAfterScroll,
    );

    const deltas = [];
    for (let i = 1; i < frameTimestamps.length; i += 1) {
      deltas.push(frameTimestamps[i] - frameTimestamps[i - 1]);
    }
    const sortedDeltas = [...deltas].sort((a, b) => a - b);
    const meanFrameMs =
      deltas.reduce((a, b) => a + b, 0) / (deltas.length || 1);
    const droppedFrames = deltas.filter((d) => d > JANK_THRESHOLD_MS).length;

    const memory = await page.evaluate(() => {
      const m = performance.memory;
      if (!m) return null;
      return {
        usedJSHeapSizeMB: Math.round(m.usedJSHeapSize / 1048576),
        totalJSHeapSizeMB: Math.round(m.totalJSHeapSize / 1048576),
      };
    });

    const result = {
      bookCount,
      wallClockLoadMs,
      renderMeasureMs:
        renderMeasureMs === null
          ? null
          : Math.round(renderMeasureMs * 100) / 100,
      mountedCellsInitial,
      mountedCellsAfterScroll,
      mountedCellsMaxDuringScroll,
      scrollFrameCount: frameTimestamps.length,
      scrollFrameMeanMs: Math.round(meanFrameMs * 100) / 100,
      scrollFrameP95Ms: Math.round(percentile(sortedDeltas, 0.95) * 100) / 100,
      scrollFrameMaxMs:
        Math.round((sortedDeltas[sortedDeltas.length - 1] ?? 0) * 100) / 100,
      droppedFrames,
      jankThresholdMs: Math.round(JANK_THRESHOLD_MS * 100) / 100,
      memory,
    };

    console.log(JSON.stringify(result, null, 2));

    const failures = [];
    if (mountedCellsInitial === 0 || mountedCellsInitial > MAX_MOUNTED_CELLS) {
      failures.push(
        `mountedCellsInitial ${mountedCellsInitial} outside (0, ${MAX_MOUNTED_CELLS}]`,
      );
    }
    if (
      mountedCellsMaxDuringScroll === 0 ||
      mountedCellsMaxDuringScroll > MAX_MOUNTED_CELLS
    ) {
      failures.push(
        `mountedCellsMaxDuringScroll ${mountedCellsMaxDuringScroll} outside (0, ${MAX_MOUNTED_CELLS}]`,
      );
    }

    if (failures.length > 0) {
      console.error(`FAIL:\n${failures.map((f) => ` - ${f}`).join("\n")}`);
      process.exitCode = 1;
    } else {
      console.log(
        `PASS: virtualization invariant holds at ${bookCount} books.`,
      );
    }
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
