import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  type HttpClient,
  KavitaConnector,
  KavitaError,
  type ProgressDto,
} from "../../src/index.js";

function fixture(name: string): string {
  const url = new URL(`../fixtures/kavita/${name}`, import.meta.url);
  return readFileSync(fileURLToPath(url), "utf-8");
}

interface Recorded {
  url: string;
  method: string;
  headers: Headers;
  body?: string;
}

/**
 * Routes requests by URL path to canned Kavita fixtures (bodies served as
 * `text/plain`, matching the real server's mislabeling) and records each call.
 */
function kavitaStub(): { client: HttpClient; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const client: HttpClient = {
    async fetch(url: string, init?: RequestInit) {
      calls.push({
        url,
        method: init?.method ?? "GET",
        headers: new Headers(init?.headers),
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      const path = new URL(url).pathname;
      const send = (name: string) =>
        new Response(fixture(name), {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      if (path === "/api/Plugin/authenticate") return send("user.json");
      if (path === "/api/Library/libraries") return send("libraries.json");
      if (path === "/api/Series/v2") return send("series.json");
      if (path === "/api/Series/chapter") return send("chapter.json");
      if (path === "/api/Reader/get-progress") return send("progress.json");
      if (path === "/api/Reader/progress")
        return new Response("", { status: 200 });
      if (path === "/api/Download/chapter")
        return new Response("PKfake-cbz", { status: 200 });
      return new Response("not found", { status: 404 });
    },
  };
  return { client, calls };
}

const BASE = "http://kavita.local:5000";

async function authed(): Promise<{
  connector: KavitaConnector;
  calls: Recorded[];
}> {
  const { client, calls } = kavitaStub();
  const connector = new KavitaConnector(client, BASE);
  await connector.authenticate("MY-API-KEY");
  return { connector, calls };
}

describe("KavitaConnector.authenticate (§6.5)", () => {
  it("POSTs the plugin endpoint with apiKey + pluginName and stores the JWT", async () => {
    const { client, calls } = kavitaStub();
    const connector = new KavitaConnector(client, BASE);
    const user = await connector.authenticate("MY-API-KEY");
    expect(user.token).toBe("eyJhbGciOiJIUzI1NiJ9.TEST.JWT");
    expect(connector.authenticated).toBe(true);
    const call = calls[0];
    expect(call?.method).toBe("POST");
    expect(call?.url).toBe(
      `${BASE}/api/Plugin/authenticate?apiKey=MY-API-KEY&pluginName=Libartus`,
    );
  });

  it("attaches the Bearer JWT to subsequent calls", async () => {
    const { connector, calls } = await authed();
    await connector.libraries();
    const libCall = calls.find((c) => c.url.includes("/api/Library/libraries"));
    expect(libCall?.headers.get("Authorization")).toBe(
      "Bearer eyJhbGciOiJIUzI1NiJ9.TEST.JWT",
    );
  });

  it("throws before authentication", async () => {
    const { client } = kavitaStub();
    const connector = new KavitaConnector(client, BASE);
    await expect(connector.libraries()).rejects.toThrow();
  });

  it("KavitaConnector.progress advertises page-accurate", () => {
    expect(KavitaConnector.progress).toBe("page-accurate");
  });
});

describe("KavitaConnector browse + mapping", () => {
  it("maps libraries to navigation links", async () => {
    const { connector } = await authed();
    const libs = await connector.libraries();
    expect(libs.map((l) => l.name)).toEqual(["Books", "Comics"]);
    const comicsLib = libs.find((l) => l.name === "Comics");
    expect(comicsLib && connector.libraryToNav(comicsLib)).toEqual({
      title: "Comics",
      href: "kavita:library/2",
      rel: "subsection",
    });
  });

  it("filters series by libraryId and maps a series to an Entry with cover", async () => {
    const { connector } = await authed();
    const comics = await connector.series({ libraryId: 2 });
    expect(comics.map((s) => s.name)).toEqual(["Amazing Comic"]);
    const first = comics[0] ?? { id: 0 };
    const entry = connector.seriesToEntry(first);
    expect(entry.id).toBe("kavita:series/11");
    expect(entry.series).toBe("Amazing Comic");
    // Cover URL carries the apiKey Kavita echoed back at auth time.
    expect(entry.coverUrl).toBe(
      `${BASE}/api/Image/series-cover?seriesId=11&apiKey=AAAA-BBBB-CCCC-DDDD`,
    );
  });

  it("maps a chapter to download + typed stream-pages acquisitions", async () => {
    const { connector } = await authed();
    const chapter = await connector.chapter(500);
    const entry = connector.chapterToEntry(chapter, "Amazing Comic");
    expect(entry.title).toBe("The Journey Begins");
    expect(entry.authors).toEqual(["H. G. Wells"]);

    const download = entry.acquisitions.find((a) => a.type === "download");
    expect(download?.mime).toBe("application/vnd.comicbook+zip");
    expect(download?.url).toBe(`${BASE}/api/Download/chapter?chapterId=500`);

    // stream-pages is typed only (PSE is M4) — carries page count + template.
    const stream = entry.acquisitions.find((a) => a.type === "stream-pages");
    expect(stream?.pseCount).toBe(24);
    expect(stream?.url).toContain("page={pageNumber}");
  });

  it("downloadChapter returns the raw response body", async () => {
    const { connector } = await authed();
    const res = await connector.downloadChapter(500);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("fake-cbz");
  });
});

describe("KavitaConnector two-way page-accurate progress (§6.5)", () => {
  it("reads progress and writes an updated page back", async () => {
    const { connector, calls } = await authed();
    const current = await connector.getProgress(500);
    expect(current.pageNum).toBe(3);

    const updated: ProgressDto = { ...current, pageNum: 7 };
    await connector.saveProgress(updated);

    const post = calls.find(
      (c) => c.method === "POST" && c.url.includes("/api/Reader/progress"),
    );
    expect(post?.body).toBeDefined();
    const sent = JSON.parse(post?.body ?? "{}") as ProgressDto;
    expect(sent.pageNum).toBe(7);
    expect(sent.chapterId).toBe(500);
    expect(sent.seriesId).toBe(11);
  });
});

describe("KavitaError", () => {
  it("wraps a non-2xx API response", async () => {
    const client: HttpClient = {
      async fetch() {
        return new Response("nope", { status: 500 });
      },
    };
    const connector = new KavitaConnector(client, BASE);
    await expect(connector.authenticate("k")).rejects.toBeInstanceOf(
      KavitaError,
    );
  });
});
