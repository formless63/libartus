import { describe, expect, it } from "vitest";
import { detectSource, type HttpClient } from "../src/index.js";

interface Call {
  url: string;
  headers: Headers;
}

/** A stub server described by a per-path response map. Records every request. */
function server(
  routes: Record<
    string,
    { status: number; contentType?: string; body?: string }
  >,
): { client: HttpClient; calls: Call[] } {
  const calls: Call[] = [];
  const client: HttpClient = {
    async fetch(url: string, init?: RequestInit) {
      calls.push({ url, headers: new Headers(init?.headers) });
      const path = new URL(url).pathname || "/";
      const route = routes[path] ?? routes["*"];
      if (!route) return new Response("not found", { status: 404 });
      const headers: Record<string, string> = {};
      if (route.contentType) headers["content-type"] = route.contentType;
      return new Response(route.body ?? "", { status: route.status, headers });
    },
  };
  return { client, calls };
}

describe("detectSource — kind detection (§6.9)", () => {
  it("detects Kavita from the unauthenticated health endpoint", async () => {
    const { client } = server({ "/api/health": { status: 200, body: "Ok" } });
    const res = await detectSource(client, "https://books.example");
    expect(res.kind).toBe("kavita");
  });

  it("detects Komga from a 401 on /api/v1 (present, needs auth)", async () => {
    const { client } = server({
      "/api/health": { status: 404 },
      "/api/v1/libraries": { status: 401 },
    });
    const res = await detectSource(client, "https://comics.example");
    expect(res.kind).toBe("komga");
    expect(res.requiresAuth).toBe(true);
  });

  it("detects an OPDS 1.2 root by atom content-type", async () => {
    const { client } = server({
      "/api/health": { status: 404 },
      "/api/v1/libraries": { status: 404 },
      "/opds": {
        status: 200,
        contentType: "application/atom+xml;profile=opds-catalog",
        body: "<feed/>",
      },
    });
    const res = await detectSource(client, "https://feed.example/opds");
    expect(res.kind).toBe("opds");
    expect(res.opdsFlavor).toBe("opds1");
  });

  it("detects an OPDS 2.0 root by JSON content-type", async () => {
    const { client } = server({
      "/api/health": { status: 404 },
      "/api/v1/libraries": { status: 404 },
      "/opds2": {
        status: 200,
        contentType: "application/opds+json",
        body: '{"links":[]}',
      },
    });
    const res = await detectSource(client, "https://feed.example/opds2");
    expect(res.kind).toBe("opds");
    expect(res.opdsFlavor).toBe("opds2");
  });

  it("reports an OPDS endpoint behind HTTP Basic as opds + requiresAuth", async () => {
    const { client } = server({
      "/api/health": { status: 404 },
      "/api/v1/libraries": { status: 404 },
      "/feeds/opds": { status: 401, contentType: "application/xhtml+xml" },
    });
    const res = await detectSource(
      client,
      "https://standardebooks.example/feeds/opds",
    );
    expect(res.kind).toBe("opds");
    expect(res.requiresAuth).toBe(true);
  });

  it("returns unknown when nothing matches", async () => {
    const { client } = server({ "*": { status: 404 } });
    const res = await detectSource(client, "https://nothing.example");
    expect(res.kind).toBe("unknown");
  });
});

describe("detectSource — §10.3 credential transport guard (NORMATIVE)", () => {
  const komgaRoutes = {
    "/api/health": { status: 404 },
    "/api/v1/libraries": {
      status: 200,
      contentType: "application/json",
      body: "[]",
    },
  };

  it("does NOT send credentials to a plain-HTTP origin without allowHttp opt-in", async () => {
    const { client, calls } = server(komgaRoutes);
    const res = await detectSource(client, "http://lan.local:25600", {
      credentials: {
        apiKey: "SECRET-KEY",
        basic: { username: "u", password: "p" },
      },
    });
    expect(res.kind).toBe("komga");
    expect(res.credentialsSent).toBe(false);
    // The secret must never appear in any probe header.
    for (const call of calls) {
      expect(call.headers.get("X-API-Key")).toBeNull();
      expect(call.headers.get("Authorization")).toBeNull();
    }
  });

  it("sends credentials to a plain-HTTP origin WITH the explicit allowHttp opt-in", async () => {
    const { client, calls } = server(komgaRoutes);
    const res = await detectSource(client, "http://lan.local:25600", {
      credentials: { apiKey: "SECRET-KEY" },
      allowHttp: true,
    });
    expect(res.credentialsSent).toBe(true);
    const komgaCall = calls.find((c) => c.url.includes("/api/v1/libraries"));
    expect(komgaCall?.headers.get("X-API-Key")).toBe("SECRET-KEY");
  });

  it("sends credentials to an HTTPS origin without any opt-in needed", async () => {
    const { client, calls } = server(komgaRoutes);
    const res = await detectSource(client, "https://cloud.example", {
      credentials: { apiKey: "SECRET-KEY" },
    });
    expect(res.credentialsSent).toBe(true);
    const komgaCall = calls.find((c) => c.url.includes("/api/v1/libraries"));
    expect(komgaCall?.headers.get("X-API-Key")).toBe("SECRET-KEY");
  });
});
