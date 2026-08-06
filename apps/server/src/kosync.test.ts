import { beforeEach, describe, expect, it } from "vitest";
import { md5Hex } from "./crypto.js";
import { makeTestServer, type TestServer } from "./testing.js";

const USER = "reader";
const PW_MD5 = md5Hex("s3cret"); // KOReader sends md5(password) as password/x-auth-key
const DOC = "deadbeefdeadbeefdeadbeefdeadbeef"; // a partial-md5 document id

let t: TestServer;

beforeEach(async () => {
  t = await makeTestServer();
});

async function createUser() {
  return t.app.request("/users/create", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: USER, password: PW_MD5 }),
  });
}

const authHeaders = { "x-auth-user": USER, "x-auth-key": PW_MD5 };

describe("kosync users", () => {
  it("creates a user (201) and rejects a duplicate (402)", async () => {
    expect((await createUser()).status).toBe(201);
    const dup = await createUser();
    expect(dup.status).toBe(402);
  });

  it("authorizes a good credential and rejects a bad one", async () => {
    await createUser();
    const ok = await t.app.request("/users/auth", { headers: authHeaders });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ authorized: "OK" });

    const bad = await t.app.request("/users/auth", {
      headers: { "x-auth-user": USER, "x-auth-key": md5Hex("wrong") },
    });
    expect(bad.status).toBe(401);

    const missing = await t.app.request("/users/auth", {
      headers: { "x-auth-user": "ghost", "x-auth-key": PW_MD5 },
    });
    expect(missing.status).toBe(401);
  });
});

describe("kosync progress round-trip", () => {
  beforeEach(createUser);

  it("stores and returns progress by document", async () => {
    const put = await t.app.request("/syncs/progress", {
      method: "PUT",
      headers: { ...authHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        document: DOC,
        progress: "/body/DocFragment[11]/body/div/p[3]/text().0",
        percentage: 0.42,
        device: "KOReader",
        device_id: "abc123",
      }),
    });
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({ document: DOC });

    const get = await t.app.request(`/syncs/progress/${DOC}`, {
      headers: authHeaders,
    });
    expect(get.status).toBe(200);
    const body = (await get.json()) as {
      document: string;
      percentage: number;
      device: string;
      device_id: string;
    };
    expect(body).toMatchObject({
      document: DOC,
      percentage: 0.42,
      device: "KOReader",
      device_id: "abc123",
    });
  });

  it("returns an empty object for an unknown document", async () => {
    const get = await t.app.request("/syncs/progress/unknownxyz", {
      headers: authHeaders,
    });
    expect(get.status).toBe(200);
    expect(await get.json()).toEqual({});
  });

  it("requires auth on progress endpoints", async () => {
    expect((await t.app.request(`/syncs/progress/${DOC}`)).status).toBe(401);
    const put = await t.app.request("/syncs/progress", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ document: DOC, percentage: 0.1 }),
    });
    expect(put.status).toBe(401);
  });

  it("bridges a kosync update into the native positions surface via a digest alias", async () => {
    const sha256 = "f".repeat(64);
    t.store.upsertAlias(sha256, DOC); // link partial-md5 (DOC) -> full sha256 bookKey

    await t.app.request("/syncs/progress", {
      method: "PUT",
      headers: { ...authHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        document: DOC,
        percentage: 0.55,
        device: "KOReader",
      }),
    });

    // A native client authorized with a bearer token now sees the same book.
    const token = t.store.mintToken("web");
    const res = await t.app.request(`/api/v1/positions/${sha256}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const body = (await res.json()) as { latest: { fraction: number } | null };
    expect(body.latest?.fraction).toBe(0.55);
  });
});
