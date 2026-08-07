import { beforeEach, describe, expect, it } from "vitest";
import { RateLimiter } from "./auth.js";
import {
  authed,
  fromPeer,
  makeTestServer,
  type TestServer,
} from "./testing.js";

const KEY = "a".repeat(64); // a plausible sha256 bookKey

let t: TestServer;
let token: string;

beforeEach(async () => {
  t = await makeTestServer();
  token = t.store.mintToken("phone");
});

describe("auth (device bearer)", () => {
  it("rejects a missing or wrong token with 401", async () => {
    expect((await t.app.request("/api/v1/positions/x")).status).toBe(401);
    const bad = await t.app.request("/api/v1/positions/x", authed("nope"));
    expect(bad.status).toBe(401);
  });

  it("accepts a minted token", async () => {
    const res = await t.app.request(`/api/v1/positions/${KEY}`, authed(token));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ bookKey: KEY, latest: null });
  });

  it("distinguishes two valid tokens (constant-time verify still matches)", async () => {
    const t2 = t.store.mintToken("tablet");
    expect(
      (await t.app.request(`/api/v1/positions/${KEY}`, authed(t2))).status,
    ).toBe(200);
    expect(
      (await t.app.request(`/api/v1/positions/${KEY}`, authed(token))).status,
    ).toBe(200);
  });
});

describe("rate limiting auth failures", () => {
  it("returns 429 after the failure budget is spent", async () => {
    const limiter = new RateLimiter(3, 60_000);
    const s = await makeTestServer({ rateLimiter: limiter });
    const req = () =>
      s.app.request("/api/v1/positions/x", {
        headers: {
          authorization: "Bearer wrong",
          "x-forwarded-for": "1.2.3.4",
        },
      });
    expect((await req()).status).toBe(401);
    expect((await req()).status).toBe(401);
    expect((await req()).status).toBe(401); // 3rd failure crosses threshold
    expect((await req()).status).toBe(429); // now limited
  });
});

// F2: the limiter must bucket on the REAL socket peer, not a client-forgeable
// forwarded header, so a direct attacker can't rotate their brute-force budget.
describe("rate limiting keys on the real socket peer (SPEC §10.4)", () => {
  const bad = "Bearer wrong";

  it("buckets by socket peer; a different peer keeps its own budget", async () => {
    const limiter = new RateLimiter(2, 60_000);
    const s = await makeTestServer({ rateLimiter: limiter });
    const fail = (peer: string) =>
      s.app.request(
        "/api/v1/positions/x",
        { headers: { authorization: bad } },
        fromPeer(peer),
      );

    expect((await fail("10.0.0.1")).status).toBe(401);
    expect((await fail("10.0.0.1")).status).toBe(401);
    expect((await fail("10.0.0.1")).status).toBe(429); // peer A exhausted
    expect((await fail("10.0.0.2")).status).toBe(401); // peer B unaffected
  });

  it("ignores X-Forwarded-For without a trusted-proxy config (attacker can't rotate)", async () => {
    const limiter = new RateLimiter(2, 60_000);
    const s = await makeTestServer({ rateLimiter: limiter }); // default: trust nothing
    const attack = (xff: string) =>
      s.app.request(
        "/api/v1/positions/x",
        { headers: { authorization: bad, "x-forwarded-for": xff } },
        fromPeer("198.51.100.7"), // one real peer, rotating XFF
      );

    expect((await attack("1.1.1.1")).status).toBe(401);
    expect((await attack("2.2.2.2")).status).toBe(401);
    expect((await attack("3.3.3.3")).status).toBe(429); // still one bucket
  });

  it("honors X-Forwarded-For only when behind a configured trusted proxy", async () => {
    const limiter = new RateLimiter(2, 60_000);
    const s = await makeTestServer({
      rateLimiter: limiter,
      trustedProxyHops: 1,
    });
    const fail = (client: string) =>
      s.app.request(
        "/api/v1/positions/x",
        { headers: { authorization: bad, "x-forwarded-for": client } },
        fromPeer("10.0.0.9"), // the trusted proxy is the socket peer
      );

    expect((await fail("1.1.1.1")).status).toBe(401);
    expect((await fail("1.1.1.1")).status).toBe(401);
    expect((await fail("1.1.1.1")).status).toBe(429); // real client 1 exhausted
    expect((await fail("2.2.2.2")).status).toBe(401); // distinct client, own budget
  });
});

describe("positions (LWW)", () => {
  it("stores and reads back a position", async () => {
    const put = await t.app.request(
      `/api/v1/positions/${KEY}`,
      authed(
        token,
        {
          device: "phone",
          locator: { cfi: "/6/4" },
          fraction: 0.25,
          updatedAt: 100,
        },
        "PUT",
      ),
    );
    expect(put.status).toBe(200);
    const get = await t.app.request(`/api/v1/positions/${KEY}`, authed(token));
    const body = (await get.json()) as { latest: { fraction: number } | null };
    expect(body.latest?.fraction).toBe(0.25);
  });

  it("ignores a stale write (older updatedAt) but accepts a newer one", async () => {
    const put = (upd: number, frac: number) =>
      t.app.request(
        `/api/v1/positions/${KEY}`,
        authed(
          token,
          { device: "phone", locator: {}, fraction: frac, updatedAt: upd },
          "PUT",
        ),
      );
    await put(200, 0.5);
    await put(100, 0.1); // stale -> ignored
    let get = await t.app.request(`/api/v1/positions/${KEY}`, authed(token));
    expect(
      ((await get.json()) as { latest: { fraction: number } }).latest.fraction,
    ).toBe(0.5);
    await put(300, 0.9); // newer -> wins
    get = await t.app.request(`/api/v1/positions/${KEY}`, authed(token));
    expect(
      ((await get.json()) as { latest: { fraction: number } }).latest.fraction,
    ).toBe(0.9);
  });

  it("converges two devices, newest updatedAt is latest", async () => {
    await t.app.request(
      `/api/v1/positions/${KEY}`,
      authed(
        token,
        { device: "phone", locator: {}, fraction: 0.3, updatedAt: 100 },
        "PUT",
      ),
    );
    await t.app.request(
      `/api/v1/positions/${KEY}`,
      authed(
        token,
        { device: "tablet", locator: {}, fraction: 0.6, updatedAt: 200 },
        "PUT",
      ),
    );
    const get = await t.app.request(`/api/v1/positions/${KEY}`, authed(token));
    const body = (await get.json()) as {
      positions: unknown[];
      latest: { device: string };
    };
    expect(body.positions).toHaveLength(2);
    expect(body.latest.device).toBe("tablet");
  });

  it("rejects a malformed body with 400", async () => {
    const res = await t.app.request(
      `/api/v1/positions/${KEY}`,
      authed(token, { locator: {}, fraction: 0.1, updatedAt: 1 }, "PUT"), // no device
    );
    expect(res.status).toBe(400);
  });
});

describe("annotations (LWW + tombstones)", () => {
  const mk = (over: Record<string, unknown> = {}) => ({
    id: "ann1",
    type: "highlight",
    cfiRange: "/6/4!/2",
    color: "yellow",
    note: "hi",
    createdAt: 10,
    updatedAt: 10,
    ...over,
  });

  it("upserts and lists (LWW ignores stale updates)", async () => {
    await t.app.request(
      `/api/v1/annotations/${KEY}`,
      authed(token, mk({ updatedAt: 20, note: "new" }), "PUT"),
    );
    await t.app.request(
      `/api/v1/annotations/${KEY}`,
      authed(token, mk({ updatedAt: 10, note: "stale" }), "PUT"),
    );
    const res = await t.app.request(
      `/api/v1/annotations/${KEY}`,
      authed(token),
    );
    const body = (await res.json()) as { annotations: Array<{ note: string }> };
    expect(body.annotations).toHaveLength(1);
    expect(body.annotations[0]?.note).toBe("new");
  });

  it("accepts a batch array", async () => {
    await t.app.request(
      `/api/v1/annotations/${KEY}`,
      authed(
        token,
        [mk({ id: "a" }), mk({ id: "b", type: "bookmark" })],
        "PUT",
      ),
    );
    const res = await t.app.request(
      `/api/v1/annotations/${KEY}`,
      authed(token),
    );
    expect(
      ((await res.json()) as { annotations: unknown[] }).annotations,
    ).toHaveLength(2);
  });

  it("DELETE writes a tombstone that surfaces in the sync read", async () => {
    await t.app.request(
      `/api/v1/annotations/${KEY}`,
      authed(token, mk(), "PUT"),
    );
    const del = await t.app.request(
      `/api/v1/annotations/${KEY}/ann1`,
      authed(token, undefined, "DELETE"),
    );
    expect(del.status).toBe(200);
    const res = await t.app.request(
      `/api/v1/annotations/${KEY}`,
      authed(token),
    );
    const rows = (
      (await res.json()) as { annotations: Array<{ deletedAt: number | null }> }
    ).annotations;
    expect(rows).toHaveLength(1); // retained as a tombstone
    expect(rows[0]?.deletedAt).toBeTypeOf("number");
  });
});
