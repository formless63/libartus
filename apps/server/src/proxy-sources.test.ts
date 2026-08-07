import { describe, expect, it } from "vitest";
import type { FetchImpl } from "./routes/proxy.js";
import type { ResolveHost } from "./ssrf.js";
import { authed, makeTestServer, type TestServer } from "./testing.js";

const resolveTo =
  (ip: string): ResolveHost =>
  async () => [ip];

/** A fetch fake that records outgoing proxy calls and returns 200. */
function recordingFetch() {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const impl: FetchImpl = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response("ok", { status: 200 });
  };
  return { impl, calls };
}

const register = (t: TestServer, token: string, body: unknown) =>
  t.app.request("/api/v1/proxy-sources", authed(token, body, "POST"));

describe("proxy-sources auth", () => {
  it("requires a bearer token on every verb", async () => {
    const t = await makeTestServer({ resolveHost: resolveTo("203.0.113.1") });
    expect((await t.app.request("/api/v1/proxy-sources")).status).toBe(401);
    expect(
      (
        await t.app.request("/api/v1/proxy-sources", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        })
      ).status,
    ).toBe(401);
    expect(
      (await t.app.request("/api/v1/proxy-sources/x", { method: "DELETE" }))
        .status,
    ).toBe(401);
  });
});

describe("proxy-sources upsert + secret hiding", () => {
  it("stores the credential server-side and never returns it", async () => {
    const t = await makeTestServer({ resolveHost: resolveTo("203.0.113.1") });
    const token = t.store.mintToken("web");

    const res = await register(t, token, {
      id: "kavita",
      baseUrl: "https://books.example",
      injectHeaders: {
        Authorization: "Bearer UPSTREAM-SECRET",
        "x-api-key": "K",
      },
    });
    expect(res.status).toBe(200);
    const view = (await res.json()) as Record<string, unknown>;
    expect(view).toMatchObject({
      id: "kavita",
      baseUrl: "https://books.example",
      allowPrivate: false,
      hasCredentials: true,
    });
    expect(JSON.stringify(view)).not.toContain("UPSTREAM-SECRET");
    expect(JSON.stringify(view)).not.toContain("injectHeaders");

    // The real credential lives server-side only.
    expect(t.store.getProxySource("kavita")?.injectHeaders.Authorization).toBe(
      "Bearer UPSTREAM-SECRET",
    );

    // Neither list nor get leaks it.
    const listBody = await (
      await t.app.request("/api/v1/proxy-sources", authed(token))
    ).text();
    expect(listBody).not.toContain("UPSTREAM-SECRET");
    expect(listBody).not.toContain("injectHeaders");
    expect(listBody).toContain("kavita");

    const one = await t.app.request(
      "/api/v1/proxy-sources/kavita",
      authed(token),
    );
    expect(one.status).toBe(200);
    const oneBody = await one.text();
    expect(oneBody).not.toContain("UPSTREAM-SECRET");
    expect(JSON.parse(oneBody)).toMatchObject({
      id: "kavita",
      hasCredentials: true,
    });
  });

  it("upserts by id (update replaces baseUrl + creds)", async () => {
    const t = await makeTestServer({ resolveHost: resolveTo("203.0.113.1") });
    const token = t.store.mintToken("web");
    await register(t, token, {
      id: "kavita",
      baseUrl: "https://books.example",
      injectHeaders: { Authorization: "Bearer OLD" },
    });
    const upd = await register(t, token, {
      id: "kavita",
      baseUrl: "https://books.example/v2",
      injectHeaders: {},
    });
    expect(upd.status).toBe(200);
    expect(await upd.json()).toMatchObject({
      baseUrl: "https://books.example/v2",
      hasCredentials: false,
    });
    expect(t.store.getProxySource("kavita")?.injectHeaders).toEqual({});
  });

  it("404s an unknown source on get", async () => {
    const t = await makeTestServer({ resolveHost: resolveTo("203.0.113.1") });
    const token = t.store.mintToken("web");
    expect(
      (await t.app.request("/api/v1/proxy-sources/nope", authed(token))).status,
    ).toBe(404);
  });
});

describe("proxy-sources delete", () => {
  it("removes a source and 404s a second delete", async () => {
    const t = await makeTestServer({ resolveHost: resolveTo("203.0.113.1") });
    const token = t.store.mintToken("web");
    await register(t, token, {
      id: "kavita",
      baseUrl: "https://books.example",
      injectHeaders: { Authorization: "Bearer X" },
    });
    const del = await t.app.request(
      "/api/v1/proxy-sources/kavita",
      authed(token, undefined, "DELETE"),
    );
    expect(del.status).toBe(200);
    expect(t.store.getProxySource("kavita")).toBeUndefined();
    expect(
      (
        await t.app.request(
          "/api/v1/proxy-sources/kavita",
          authed(token, undefined, "DELETE"),
        )
      ).status,
    ).toBe(404);
  });
});

describe("proxy-sources baseUrl validation (SSRF at registration)", () => {
  it("rejects a malformed baseUrl, bad id, and plain-http without opt-in", async () => {
    const t = await makeTestServer({ resolveHost: resolveTo("203.0.113.1") });
    const token = t.store.mintToken("web");
    expect(
      (await register(t, token, { id: "a", baseUrl: "notaurl" })).status,
    ).toBe(400);
    expect(
      (
        await register(t, token, {
          id: "bad/id",
          baseUrl: "https://books.example",
        })
      ).status,
    ).toBe(400);
    expect(
      (await register(t, token, { id: "b", baseUrl: "http://books.example" }))
        .status,
    ).toBe(400);
    // Nothing was persisted.
    expect(t.store.listProxySources()).toHaveLength(0);
  });

  it("allows a plain-http private source with the opt-in", async () => {
    const t = await makeTestServer({ resolveHost: resolveTo("192.168.1.10") });
    const token = t.store.mintToken("web");
    const res = await register(t, token, {
      id: "lan",
      baseUrl: "http://192.168.1.10:5000",
      injectHeaders: {},
      allowPrivate: true,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ allowPrivate: true });
  });

  it("rejects a cloud-metadata baseUrl even with allowPrivate (not a bypass)", async () => {
    const t = await makeTestServer({
      resolveHost: resolveTo("169.254.169.254"),
    });
    const token = t.store.mintToken("web");
    const res = await register(t, token, {
      id: "evil",
      baseUrl: "https://metadata.example",
      injectHeaders: { Authorization: "Bearer X" },
      allowPrivate: true,
    });
    expect(res.status).toBe(400);
    expect((await res.json()) as { reason: string }).toMatchObject({
      reason: "metadata",
    });
    expect(t.store.getProxySource("evil")).toBeUndefined();
  });

  it("rejects a link-local baseUrl for a public source", async () => {
    const t = await makeTestServer({ resolveHost: resolveTo("169.254.10.1") });
    const token = t.store.mintToken("web");
    const res = await register(t, token, {
      id: "ll",
      baseUrl: "https://ll.example",
      injectHeaders: {},
    });
    expect(res.status).toBe(400);
    expect((await res.json()) as { reason: string }).toMatchObject({
      reason: "blocked-address",
    });
  });
});

describe("proxy-sources end-to-end with the proxy", () => {
  it("a registered source is reachable via the proxy with creds injected and client Authorization stripped", async () => {
    const { impl, calls } = recordingFetch();
    const t = await makeTestServer({
      fetchImpl: impl,
      resolveHost: resolveTo("203.0.113.1"),
    });
    const token = t.store.mintToken("web");

    const reg = await register(t, token, {
      id: "kavita",
      baseUrl: "https://books.example",
      injectHeaders: {
        Authorization: "Bearer UPSTREAM-SECRET",
        "x-api-key": "K",
      },
    });
    expect(reg.status).toBe(200);

    const proxied = await t.app.request("/proxy/kavita/api/me", {
      headers: { authorization: `Bearer ${token}`, cookie: "s=leak" },
    });
    expect(proxied.status).toBe(200);
    expect(calls[0]?.url).toBe("https://books.example/api/me");

    const sent = new Headers(calls[0]?.init?.headers);
    // Client bearer replaced by the stored server-side credential.
    expect(sent.get("authorization")).toBe("Bearer UPSTREAM-SECRET");
    expect(sent.get("authorization")).not.toContain(token);
    expect(sent.get("x-api-key")).toBe("K");
    expect(sent.has("cookie")).toBe(false);
  });
});
