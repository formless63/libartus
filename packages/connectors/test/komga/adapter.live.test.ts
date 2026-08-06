/**
 * Komga LIVE integration harness — SPEC §6.6. Drives the real `KomgaConnector`
 * against a live, provisioned Komga in `docker/dev-servers` (NOT fixtures).
 * SKIPPED by default so `pnpm check` / CI stay green without Docker — it runs
 * only when `KOMGA_LIVE=1` AND the server is reachable.
 *
 * Provision + run (see docker/dev-servers/README.md → "Provision Komga …"):
 *
 *   docker compose -f docker/dev-servers/compose.yml up -d      # wait UP
 *   export $(bash docker/dev-servers/provision-komga.sh | tail -1)  # KOMGA_API_KEY=…
 *   KOMGA_LIVE=1 pnpm test
 *
 * Auth: prefer `KOMGA_API_KEY` (X-API-Key). Otherwise HTTP Basic with
 * `KOMGA_EMAIL`/`KOMGA_PASSWORD` (the dev-default admin from provision-komga.sh).
 * Credentials are injected via env and never persisted (SPEC §10.2).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type HttpClient,
  type KomgaAuth,
  KomgaConnector,
} from "../../src/index.js";

const LIVE = process.env.KOMGA_LIVE === "1";
const BASE = (process.env.KOMGA_URL ?? "http://localhost:25600").replace(
  /\/+$/,
  "",
);
const EMAIL = process.env.KOMGA_EMAIL ?? "dev@libartus.local";
const PASSWORD = process.env.KOMGA_PASSWORD ?? "Libartus!23";

const nodeHttp: HttpClient = { fetch: (url, init) => fetch(url, init) };

async function reachable(): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    const res = await fetch(`${BASE}/actuator/health`, { signal: ctrl.signal });
    clearTimeout(t);
    return res.ok;
  } catch {
    return false;
  }
}

function resolveAuth(): KomgaAuth {
  const key = process.env.KOMGA_API_KEY;
  if (key) return { apiKey: key };
  return { basic: { username: EMAIL, password: PASSWORD } };
}

describe.skipIf(!LIVE)("KomgaConnector — LIVE dev container (§6.6)", () => {
  let connector: KomgaConnector;
  let live = false;
  let seriesId = "";
  let bookId = "";
  let pageCount = 0;

  beforeAll(async () => {
    live = await reachable();
    if (!live) return;
    connector = new KomgaConnector(nodeHttp, BASE, resolveAuth());
    const series = await connector.series();
    for (const s of series) {
      const books = await connector.books(s.id);
      const book = books[0];
      if (book) {
        seriesId = s.id;
        bookId = book.id;
        pageCount = book.media.pagesCount;
        break;
      }
    }
  }, 30_000);

  it("browses libraries, series, and books", async () => {
    if (!live) return;
    const libs = await connector.libraries();
    expect(libs.length).toBeGreaterThan(0);
    expect(seriesId).not.toBe("");
    expect(bookId).not.toBe("");
    expect(pageCount).toBeGreaterThan(0);
  });

  it("fetches a real cover image", async () => {
    if (!live) return;
    const res = await nodeHttp.fetch(connector.seriesCoverUrl(seriesId), {
      headers: connector.imageHeaders(),
    });
    expect(res.ok).toBe(true);
    const buf = new Uint8Array(await res.arrayBuffer());
    const png = buf[0] === 0x89 && buf[1] === 0x50;
    const jpg = buf[0] === 0xff && buf[1] === 0xd8;
    expect(buf.length > 0 && (png || jpg)).toBe(true);
  });

  it("downloads a book file (ZIP/CBZ magic)", async () => {
    if (!live) return;
    const res = await connector.downloadBook(bookId);
    expect(res.ok).toBe(true);
    const buf = new Uint8Array(await res.arrayBuffer());
    expect(buf[0]).toBe(0x50); // 'P'
    expect(buf[1]).toBe(0x4b); // 'K'
  });

  it("streams pages via a 0-based PageProvider (native endpoint)", async () => {
    if (!live) return;
    const provider = await connector.bookPageProvider(bookId, pageCount);
    expect(provider.count).toBe(pageCount);
    const first = await provider.fetchPage(0);
    expect(first.length).toBeGreaterThan(0);
    // A real image — PNG or JPEG magic.
    const png = first[0] === 0x89 && first[1] === 0x50;
    const jpg = first[0] === 0xff && first[1] === 0xd8;
    expect(png || jpg).toBe(true);
  });

  it("round-trips two-way page-accurate progress", async () => {
    if (!live) return;
    await connector.updateProgress(bookId, { page: 1 });
    const first = await connector.getProgress(bookId);
    expect(first?.page).toBe(1);

    await connector.updateProgress(bookId, { page: 2 });
    const second = await connector.getProgress(bookId);
    expect(second?.page).toBe(2);
  });

  afterAll(() => {
    if (LIVE && !live) {
      console.warn(
        `[komga.live] KOMGA_LIVE=1 but ${BASE} unreachable — live assertions skipped`,
      );
    }
  });
});
