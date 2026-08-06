/**
 * Kavita LIVE integration harness — SPEC §6.5, M2 acceptance (§13: "Kavita
 * browse + cover grid + download + two-way page-accurate progress verified
 * against dev container").
 *
 * This is the D1 harness: it drives the real `KavitaConnector` against a live,
 * provisioned Kavita in `docker/dev-servers` (NOT fixtures). It is SKIPPED by
 * default so `pnpm check` / CI stay green without Docker — it runs only when
 * `KAVITA_LIVE=1` AND the server is reachable.
 *
 * Provisioning + run procedure: docker/dev-servers/README.md → "Kavita live
 * integration test". In short:
 *
 *   docker compose -f docker/dev-servers/compose.yml up -d   # wait healthy
 *   bash docker/dev-servers/provision-kavita.sh              # prints KAVITA_API_KEY=…
 *   KAVITA_LIVE=1 KAVITA_API_KEY=<key> pnpm test
 *
 * Credentials are injected via env and never stored (SPEC §10.2). If
 * KAVITA_API_KEY is not supplied, the harness logs in with the dev-default
 * admin (KAVITA_USERNAME/KAVITA_PASSWORD, matching provision-kavita.sh) purely
 * to obtain the per-install API key at runtime — it is held in memory only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type HttpClient, KavitaConnector } from "../../src/index.js";

const LIVE = process.env.KAVITA_LIVE === "1";
const BASE = (process.env.KAVITA_URL ?? "http://localhost:5000").replace(
  /\/+$/,
  "",
);
const USERNAME = process.env.KAVITA_USERNAME ?? "endpaper";
const PASSWORD = process.env.KAVITA_PASSWORD ?? "Endpaper!23";

/** Node global-fetch transport — the injected HttpClient for the live run. */
const nodeHttp: HttpClient = {
  fetch: (url, init) => fetch(url, init),
};

/** True if the Kavita health endpoint answers within a short budget. */
async function reachable(): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    const res = await fetch(`${BASE}/api/health`, { signal: ctrl.signal });
    clearTimeout(t);
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Resolves the per-install API key: prefer the injected `KAVITA_API_KEY`,
 * else log in with the dev-default admin to read it off the UserDto.
 */
async function resolveApiKey(): Promise<string> {
  const injected = process.env.KAVITA_API_KEY;
  if (injected) return injected;
  const res = await fetch(`${BASE}/api/Account/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
  });
  if (!res.ok)
    throw new Error(
      `login failed (${res.status}); set KAVITA_API_KEY or run provision-kavita.sh`,
    );
  // Kavita mislabels JSON as text/plain — parse from text.
  const user = JSON.parse(await res.text()) as { apiKey?: string };
  if (!user.apiKey) throw new Error("login returned no apiKey");
  return user.apiKey;
}

// Env gate keeps CI green without Docker; reachability is re-checked in
// beforeAll so a stale KAVITA_LIVE=1 with no container skips instead of failing.
describe.skipIf(!LIVE)("KavitaConnector — LIVE dev container (§6.5)", () => {
  let connector: KavitaConnector;
  let live = false;

  // Discovered from the running server (no hard-coded IDs).
  let chapterId = 0;
  let progressCtx: {
    seriesId: number;
    volumeId: number;
    chapterId: number;
    libraryId: number;
  };
  let coverSeriesId = 0;

  beforeAll(async () => {
    live = await reachable();
    if (!live) return;
    const apiKey = await resolveApiKey();
    connector = new KavitaConnector(nodeHttp, BASE);
    await connector.authenticate(apiKey);

    // Walk libraries → series → volume → chapter to get real IDs.
    const series = await connector.series();
    for (const s of series) {
      if (typeof s.id !== "number" || typeof s.libraryId !== "number") continue;
      const vols = await connector.volumes(s.id);
      const vol = vols.find((v) => (v.chapters?.length ?? 0) > 0);
      const chap = vol?.chapters?.[0];
      if (
        vol &&
        chap &&
        typeof vol.id === "number" &&
        typeof chap.id === "number"
      ) {
        chapterId = chap.id;
        progressCtx = {
          seriesId: s.id,
          volumeId: vol.id,
          chapterId: chap.id,
          libraryId: s.libraryId,
        };
        break;
      }
    }
  }, 30_000);

  it("authenticates apiKey → JWT → Bearer", async () => {
    if (!live) return;
    expect(connector.authenticated).toBe(true);
  });

  it("browses libraries and series", async () => {
    if (!live) return;
    const libs = await connector.libraries();
    expect(libs.length).toBeGreaterThan(0);
    const series = await connector.series();
    expect(series.length).toBeGreaterThan(0);
    // libraryId filtering narrows the result set.
    const someLib = libs[0]?.id;
    if (typeof someLib === "number") {
      const inLib = await connector.series({ libraryId: someLib });
      expect(inLib.every((s) => s.libraryId === someLib)).toBe(true);
    }
    expect(progressCtx).toBeDefined();
    expect(chapterId).toBeGreaterThan(0);
  });

  it("fetches a real cover image", async () => {
    if (!live) return;
    // Not every series has an embedded cover (e.g. a bare EPUB) — find one that
    // does and assert real image bytes, not fixtures.
    const series = await connector.series();
    for (const s of series) {
      if (typeof s.id !== "number") continue;
      const res = await nodeHttp.fetch(connector.seriesCoverUrl(s.id));
      if (!res.ok) continue;
      const buf = new Uint8Array(await res.arrayBuffer());
      const png = buf[0] === 0x89 && buf[1] === 0x50; // \x89PNG
      const jpg = buf[0] === 0xff && buf[1] === 0xd8; // JPEG SOI
      if (buf.length > 0 && (png || jpg)) {
        coverSeriesId = s.id;
        expect(buf.length).toBeGreaterThan(0);
        break;
      }
    }
    expect(coverSeriesId).toBeGreaterThan(0);
  });

  it("downloads a chapter file", async () => {
    if (!live) return;
    const res = await connector.downloadChapter(chapterId);
    expect(res.ok).toBe(true);
    const buf = new Uint8Array(await res.arrayBuffer());
    expect(buf.length).toBeGreaterThan(0);
    // Seeded fixtures are ZIP-family (EPUB/CBZ) → "PK" local-file-header magic.
    expect(buf[0]).toBe(0x50);
    expect(buf[1]).toBe(0x4b);
  });

  it("round-trips two-way page-accurate progress (M2 acceptance)", async () => {
    if (!live) return;
    // Write page 1, read it back, assert it matches the server.
    await connector.saveProgress({ ...progressCtx, pageNum: 1 });
    const first = await connector.getProgress(chapterId);
    expect(first.pageNum).toBe(1);
    expect(first.chapterId).toBe(progressCtx.chapterId);
    expect(first.seriesId).toBe(progressCtx.seriesId);

    // Update to page 2, read again, assert the change persisted.
    await connector.saveProgress({ ...progressCtx, pageNum: 2 });
    const second = await connector.getProgress(chapterId);
    expect(second.pageNum).toBe(2);
  });

  afterAll(() => {
    if (LIVE && !live) {
      // Make the skip-on-unreachable explicit in test output.
      console.warn(
        `[kavita.live] KAVITA_LIVE=1 but ${BASE} unreachable — live assertions skipped`,
      );
    }
  });
});
