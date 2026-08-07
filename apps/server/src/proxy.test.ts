import { describe, expect, it, vi } from "vitest";
import type { FetchImpl } from "./routes/proxy.js";
import type { ResolveHost } from "./ssrf.js";
import { makeTestServer, type TestServer } from "./testing.js";

const BASE = "https://books.example";

/** A fetch fake that records outgoing calls and returns a scripted response. */
function recordingFetch(
  responder: (
    url: string,
    init: RequestInit | undefined,
    call: number,
  ) => Response,
) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const impl: FetchImpl = async (input, init) => {
    calls.push({ url: String(input), init });
    return responder(String(input), init, calls.length);
  };
  return { impl, calls };
}

const resolveTo =
  (ip: string): ResolveHost =>
  async () => [ip];

async function setup(opts: {
  fetchImpl: FetchImpl;
  resolveHost: ResolveHost;
  allowPrivate?: boolean;
  injectHeaders?: Record<string, string>;
}): Promise<{ t: TestServer; token: string }> {
  const t = await makeTestServer({
    fetchImpl: opts.fetchImpl,
    resolveHost: opts.resolveHost,
  });
  t.store.upsertProxySource({
    id: "kavita",
    baseUrl: BASE,
    injectHeaders: opts.injectHeaders ?? {
      Authorization: "Bearer UPSTREAM-SECRET",
    },
    allowPrivate: opts.allowPrivate ?? false,
  });
  const token = t.store.mintToken("web");
  return { t, token };
}

const bearer = (token: string, extra: Record<string, string> = {}) => ({
  headers: { authorization: `Bearer ${token}`, ...extra },
});

describe("proxy auth + routing", () => {
  it("requires a bearer token", async () => {
    const { impl } = recordingFetch(() => new Response("x"));
    const t = await makeTestServer({
      fetchImpl: impl,
      resolveHost: resolveTo("203.0.113.1"),
    });
    expect((await t.app.request("/proxy/kavita/api")).status).toBe(401);
  });

  it("404s an unconfigured source (no fetch issued)", async () => {
    const { impl, calls } = recordingFetch(() => new Response("x"));
    const { t, token } = await setup({
      fetchImpl: impl,
      resolveHost: resolveTo("203.0.113.1"),
    });
    const res = await t.app.request("/proxy/nope/api", bearer(token));
    expect(res.status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it("forwards path + query to the configured origin", async () => {
    const { impl, calls } = recordingFetch(
      () => new Response("ok", { status: 200 }),
    );
    const { t, token } = await setup({
      fetchImpl: impl,
      resolveHost: resolveTo("203.0.113.1"),
    });
    const res = await t.app.request(
      "/proxy/kavita/api/series?libraryId=2",
      bearer(token),
    );
    expect(res.status).toBe(200);
    expect(calls[0]?.url).toBe(`${BASE}/api/series?libraryId=2`);
  });
});

describe("proxy credential handling (SSRF guard: auth strip + inject)", () => {
  it("strips the client Authorization + cookies and injects the stored cred", async () => {
    const { impl, calls } = recordingFetch(() => new Response("ok"));
    const { t, token } = await setup({
      fetchImpl: impl,
      resolveHost: resolveTo("203.0.113.1"),
      injectHeaders: {
        Authorization: "Bearer UPSTREAM-SECRET",
        "x-api-key": "K",
      },
    });
    await t.app.request(
      "/proxy/kavita/api/me",
      bearer(token, { cookie: "session=leak", "x-forwarded-for": "9.9.9.9" }),
    );
    const sent = new Headers(calls[0]?.init?.headers);
    // The client bearer (our token) never reaches upstream — replaced by the stored cred.
    expect(sent.get("authorization")).toBe("Bearer UPSTREAM-SECRET");
    expect(sent.get("authorization")).not.toContain(token);
    expect(sent.get("x-api-key")).toBe("K");
    expect(sent.has("cookie")).toBe(false);
    expect(sent.has("x-forwarded-for")).toBe(false);
  });
});

// F4: a compromised/hostile configured book server must not be able to plant a
// cookie or an auth prompt on our sync-server origin via response headers.
describe("proxy response header hygiene (SSRF guard: strip cred headers)", () => {
  it("strips Set-Cookie / WWW-Authenticate but keeps benign headers", async () => {
    const { impl } = recordingFetch(
      () =>
        new Response("body", {
          status: 200,
          headers: {
            "set-cookie": "sid=abc; Path=/; HttpOnly",
            "www-authenticate": 'Basic realm="upstream"',
            "proxy-authenticate": "Basic",
            "content-type": "text/plain",
          },
        }),
    );
    const { t, token } = await setup({
      fetchImpl: impl,
      resolveHost: resolveTo("203.0.113.1"),
    });
    const res = await t.app.request("/proxy/kavita/api/me", bearer(token));
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("www-authenticate")).toBeNull();
    expect(res.headers.get("proxy-authenticate")).toBeNull();
    expect(res.headers.get("content-type")).toBe("text/plain"); // benign header survives
    expect(await res.text()).toBe("body");
  });
});

describe("proxy SSRF address guards", () => {
  it("rejects a link-local (169.254) target", async () => {
    const { impl, calls } = recordingFetch(() => new Response("x"));
    const { t, token } = await setup({
      fetchImpl: impl,
      resolveHost: resolveTo("169.254.10.1"),
    });
    const res = await t.app.request("/proxy/kavita/api", bearer(token));
    expect(res.status).toBe(502);
    expect((await res.json()) as { reason: string }).toMatchObject({
      reason: "blocked-address",
    });
    expect(calls).toHaveLength(0); // never fetched
  });

  it("rejects loopback unless the source is admin-configured private", async () => {
    const blocked = await setup({
      fetchImpl: recordingFetch(() => new Response("x")).impl,
      resolveHost: resolveTo("127.0.0.1"),
      allowPrivate: false,
    });
    expect(
      (await blocked.t.app.request("/proxy/kavita/api", bearer(blocked.token)))
        .status,
    ).toBe(502);

    const { impl } = recordingFetch(() => new Response("ok", { status: 200 }));
    const allowed = await setup({
      fetchImpl: impl,
      resolveHost: resolveTo("127.0.0.1"),
      allowPrivate: true,
    });
    expect(
      (await allowed.t.app.request("/proxy/kavita/api", bearer(allowed.token)))
        .status,
    ).toBe(200);
  });

  it("rejects cloud metadata even for an allowPrivate source", async () => {
    const { impl } = recordingFetch(() => new Response("x"));
    const { t, token } = await setup({
      fetchImpl: impl,
      resolveHost: resolveTo("169.254.169.254"),
      allowPrivate: true,
    });
    const res = await t.app.request("/proxy/kavita/api", bearer(token));
    expect(res.status).toBe(502);
    expect((await res.json()) as { reason: string }).toMatchObject({
      reason: "metadata",
    });
  });
});

describe("proxy redirect guards", () => {
  it("rejects a redirect off the configured origin", async () => {
    const { impl, calls } = recordingFetch(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://evil.example/steal" },
        }),
    );
    const { t, token } = await setup({
      fetchImpl: impl,
      resolveHost: resolveTo("203.0.113.1"),
    });
    const res = await t.app.request("/proxy/kavita/api", bearer(token));
    expect(res.status).toBe(502);
    expect((await res.json()) as { reason: string }).toMatchObject({
      reason: "redirect-off-origin",
    });
    expect(calls).toHaveLength(1); // followed nowhere
  });

  it("follows a same-origin redirect", async () => {
    const responder = vi.fn(
      (_url: string, _init: RequestInit | undefined, call: number) =>
        call === 1
          ? new Response(null, {
              status: 302,
              headers: { location: `${BASE}/api/v2/next` },
            })
          : new Response("landed", { status: 200 }),
    );
    const { impl, calls } = recordingFetch(responder);
    const { t, token } = await setup({
      fetchImpl: impl,
      resolveHost: resolveTo("203.0.113.1"),
    });
    const res = await t.app.request("/proxy/kavita/api/start", bearer(token));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("landed");
    expect(calls).toHaveLength(2);
    expect(calls[1]?.url).toBe(`${BASE}/api/v2/next`);
  });
});
