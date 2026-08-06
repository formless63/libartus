/**
 * Perf harness entry (M2-12) — mounted by `harness.html`, driven by
 * `run.mjs`. See both for context. Renders `LibraryGrid` with `?count=`
 * (default 5000) synthetic books from the real seed generator, no DB in the
 * loop, and signals `window.__perfReady` once mounted and painted so the
 * driver can start measuring.
 */
import { LibraryGrid, type LibraryItem } from "@endpaper/ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { generateBooks } from "../src/db/seed.js";
import "../src/styles.css";

declare global {
  interface Window {
    __perfReady?: boolean;
  }
}

const params = new URLSearchParams(location.search);
const count = Number(params.get("count") ?? "5000");

const items: LibraryItem[] = generateBooks(count, {
  idPrefix: "perf",
  now: 0,
}).map((book) => ({
  id: book.id,
  title: book.title,
  authors: book.authors,
  series: book.series,
  seriesIndex: book.seriesIndex,
  coverPath: book.coverPath,
}));

const root = document.getElementById("root");
if (!root) throw new Error("missing #root element");

performance.mark("lib-render-start");

createRoot(root).render(
  <StrictMode>
    <div style={{ height: "100vh" }}>
      <LibraryGrid
        items={items}
        onOpenBook={() => {}}
        ariaLabel="Perf library"
      />
    </div>
  </StrictMode>,
);

// Two rAFs: one for the commit to flush to the DOM, one for the browser to
// paint it — matches the pattern used to wait past React's commit phase
// before measuring in real-browser tests elsewhere in the repo.
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    performance.mark("lib-render-end");
    performance.measure("lib-render", "lib-render-start", "lib-render-end");
    window.__perfReady = true;
  });
});
