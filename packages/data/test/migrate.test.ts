import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { betterSqliteExec } from "../src/exec/better-sqlite.js";
import { MIGRATIONS, runMigrations } from "../src/migrate.js";

const EXPECTED_TABLES = [
  "annotations",
  "books",
  "download_queue",
  "files",
  "panel_cache",
  "positions",
  "settings",
  "sources",
];

const EXPECTED_INDEXES = [
  "annotations_book_idx",
  "books_source_idx",
  "books_series_idx",
  "books_title_idx",
  "books_added_idx",
  "books_source_external_idx",
  "files_book_idx",
  "files_sha256_idx",
  "download_queue_book_idx",
  "download_queue_state_idx",
];

describe("runMigrations", () => {
  let raw: Database.Database;

  beforeEach(() => {
    raw = new Database(":memory:");
  });

  it("creates every schema table on a fresh DB", async () => {
    const applied = await runMigrations(betterSqliteExec(raw));
    expect(applied).toEqual(MIGRATIONS.map((m) => m.tag));

    const tables = raw
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all()
      .map((r) => (r as { name: string }).name);
    for (const t of EXPECTED_TABLES) expect(tables).toContain(t);
  });

  it("creates every named index", async () => {
    await runMigrations(betterSqliteExec(raw));
    const indexes = raw
      .prepare("SELECT name FROM sqlite_master WHERE type='index'")
      .all()
      .map((r) => (r as { name: string }).name);
    for (const i of EXPECTED_INDEXES) expect(indexes).toContain(i);
  });

  it("records applied migrations in the tracking table", async () => {
    await runMigrations(betterSqliteExec(raw));
    const tags = raw
      .prepare("SELECT tag FROM _endpaper_migrations ORDER BY tag")
      .all()
      .map((r) => (r as { tag: string }).tag);
    expect(tags).toEqual(MIGRATIONS.map((m) => m.tag));
  });

  it("is idempotent — a second run applies nothing", async () => {
    const exec = betterSqliteExec(raw);
    await runMigrations(exec);
    const second = await runMigrations(exec);
    expect(second).toEqual([]);
  });

  it("enforces the composite panel_cache primary key", async () => {
    await runMigrations(betterSqliteExec(raw));
    const cols = raw
      .prepare("PRAGMA table_info('panel_cache')")
      .all() as Array<{ name: string; pk: number }>;
    const pk = cols
      .filter((c) => c.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((c) => c.name);
    expect(pk).toEqual(["image_hash", "algo_version"]);
  });
});
