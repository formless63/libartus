import { beforeEach, describe, expect, it } from "vitest";
import {
  deleteBook,
  enqueueDownload,
  getBook,
  getFileBySha256,
  getPanelCache,
  getPosition,
  getSetting,
  listAnnotations,
  listBooks,
  listDownloads,
  listFilesByBook,
  putPanelCache,
  putPosition,
  setSetting,
  softDeleteAnnotation,
  updateDownload,
  upsertAnnotation,
  upsertBook,
  upsertFile,
  upsertSource,
} from "../src/index.js";
import { makeTestDb, type TestDb } from "./helpers.js";

let t: TestDb;

beforeEach(async () => {
  t = await makeTestDb();
});

async function seedBook(
  id: string,
  over: Partial<Parameters<typeof upsertBook>[1]> = {},
) {
  await upsertBook(t.db, {
    id,
    title: `Title ${id}`,
    authors: [`Author ${id}`],
    mime: "application/epub+zip",
    addedAt: Date.now(),
    ...over,
  });
}

describe("sources", () => {
  it("upserts and never stores a secret (authRef is a key name)", async () => {
    await upsertSource(t.db, {
      id: "s1",
      kind: "kavita",
      baseUrl: "https://books.example",
      name: "Home",
      authRef: "secure-store://kavita/s1",
      createdAt: Date.now(),
    });
    const row = t.raw
      .prepare("SELECT auth_ref, allow_http FROM sources WHERE id='s1'")
      .get() as { auth_ref: string; allow_http: number };
    expect(row.auth_ref).toBe("secure-store://kavita/s1");
    expect(row.allow_http).toBe(0); // boolean default false → 0
  });
});

describe("books", () => {
  it("round-trips JSON authors and upsert-updates in place", async () => {
    await seedBook("b1", { authors: ["Ada", "Grace"] });
    const got = await getBook(t.db, "b1");
    expect(got?.authors).toEqual(["Ada", "Grace"]);

    await upsertBook(t.db, {
      id: "b1",
      title: "Renamed",
      authors: ["Ada"],
      mime: "application/epub+zip",
      addedAt: got?.addedAt ?? 0,
    });
    expect((await getBook(t.db, "b1"))?.title).toBe("Renamed");
    expect(await listBooks(t.db)).toHaveLength(1);
  });

  it("filters, sorts and paginates (SPEC §8)", async () => {
    await seedBook("a", { title: "Alpha", addedAt: 1 });
    await seedBook("b", { title: "Bravo", addedAt: 2 });
    await seedBook("c", { title: "Charlie", series: "Zeta", addedAt: 3 });

    const byTitle = await listBooks(t.db, { sort: "title", order: "asc" });
    expect(byTitle.map((b) => b.id)).toEqual(["a", "b", "c"]);

    const filtered = await listBooks(t.db, { filter: "brav" });
    expect(filtered.map((b) => b.id)).toEqual(["b"]);

    const bySeries = await listBooks(t.db, { series: "Zeta" });
    expect(bySeries.map((b) => b.id)).toEqual(["c"]);

    const paged = await listBooks(t.db, {
      sort: "added",
      order: "asc",
      limit: 1,
      offset: 1,
    });
    expect(paged.map((b) => b.id)).toEqual(["b"]);
  });
});

describe("files", () => {
  it("looks up by sha256 and cascades on book delete", async () => {
    await seedBook("b1");
    await upsertFile(t.db, {
      id: "f1",
      bookId: "b1",
      path: "opfs/b1.epub",
      bytes: 123,
      sha256: "deadbeef",
      downloadedAt: Date.now(),
    });
    expect((await getFileBySha256(t.db, "deadbeef"))?.id).toBe("f1");
    expect(await listFilesByBook(t.db, "b1")).toHaveLength(1);

    await deleteBook(t.db, "b1");
    expect(await listFilesByBook(t.db, "b1")).toHaveLength(0);
  });
});

describe("positions (LWW)", () => {
  it("keeps the newer write and ignores a stale one", async () => {
    await putPosition(t.db, {
      bookId: "b1",
      device: "phone",
      locator: { cfi: "/6/2!" },
      fraction: 0.1,
      updatedAt: 100,
    });
    await putPosition(t.db, {
      bookId: "b1",
      device: "phone",
      locator: { cfi: "/6/4!" },
      fraction: 0.5,
      updatedAt: 200,
    });
    // Stale write — older updatedAt — must be dropped.
    const winner = await putPosition(t.db, {
      bookId: "b1",
      device: "phone",
      locator: { cfi: "/6/2!" },
      fraction: 0.1,
      updatedAt: 150,
    });
    expect(winner.fraction).toBe(0.5);
    const stored = await getPosition(t.db, "b1", "phone");
    expect(stored?.fraction).toBe(0.5);
    expect(stored?.locator).toEqual({ cfi: "/6/4!" });
  });
});

describe("annotations (tombstones + LWW)", () => {
  it("soft-deletes and hides tombstones by default", async () => {
    await upsertAnnotation(t.db, {
      id: "an1",
      bookId: "b1",
      type: "highlight",
      cfiRange: "/6/2!,/6/4!",
      color: "yellow",
      createdAt: 1,
      updatedAt: 1,
    });
    expect(await listAnnotations(t.db, "b1")).toHaveLength(1);

    await softDeleteAnnotation(t.db, "an1", 5);
    expect(await listAnnotations(t.db, "b1")).toHaveLength(0);
    expect(
      await listAnnotations(t.db, "b1", { includeDeleted: true }),
    ).toHaveLength(1);
  });

  it("ignores a stale update (older updatedAt)", async () => {
    await upsertAnnotation(t.db, {
      id: "an1",
      bookId: "b1",
      type: "highlight",
      note: "new",
      createdAt: 1,
      updatedAt: 10,
    });
    await upsertAnnotation(t.db, {
      id: "an1",
      bookId: "b1",
      type: "highlight",
      note: "stale",
      createdAt: 1,
      updatedAt: 5,
    });
    const [only] = await listAnnotations(t.db, "b1");
    expect(only?.note).toBe("new");
  });
});

describe("settings", () => {
  it("stores and reads typed JSON values", async () => {
    await setSetting(t.db, "reader.theme", { name: "sepia", size: 18 });
    expect(await getSetting(t.db, "reader.theme")).toEqual({
      name: "sepia",
      size: 18,
    });
    await setSetting(t.db, "reader.theme", { name: "dark" });
    expect(await getSetting(t.db, "reader.theme")).toEqual({ name: "dark" });
    expect(await getSetting(t.db, "missing")).toBeUndefined();
  });
});

describe("download_queue", () => {
  it("enqueues, updates progress and lists by state", async () => {
    await enqueueDownload(t.db, {
      id: "d1",
      bookId: "b1",
      acquisitionUrl: "https://x/1.epub",
      createdAt: 1,
      updatedAt: 1,
    });
    expect((await listDownloads(t.db, "queued")).map((d) => d.id)).toEqual([
      "d1",
    ]);
    await updateDownload(t.db, "d1", { state: "downloading", bytesDone: 50 });
    expect(await listDownloads(t.db, "queued")).toHaveLength(0);
    const [d] = await listDownloads(t.db, "downloading");
    expect(d?.bytesDone).toBe(50);
  });
});

describe("panel_cache", () => {
  it("round-trips rects under an engine sha256:algo key", async () => {
    const key = `${"ab".repeat(32)}:1`;
    await putPanelCache(t.db, key, [{ x: 0, y: 0, width: 0.5, height: 1 }]);
    const hit = await getPanelCache(t.db, key);
    expect(hit?.algoVersion).toBe(1);
    expect(hit?.rects).toEqual([{ x: 0, y: 0, width: 0.5, height: 1 }]);
    expect(await getPanelCache(t.db, `${"ab".repeat(32)}:2`)).toBeUndefined();
  });
});
