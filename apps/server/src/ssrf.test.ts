import { describe, expect, it } from "vitest";
import { assertHostAllowed, classifyIp, SsrfError } from "./ssrf.js";

describe("classifyIp", () => {
  it("flags loopback / link-local / private / metadata ranges", () => {
    expect(classifyIp("127.0.0.1")).toBe("loopback");
    expect(classifyIp("0.0.0.0")).toBe("loopback");
    expect(classifyIp("169.254.1.1")).toBe("linklocal");
    expect(classifyIp("10.1.2.3")).toBe("private");
    expect(classifyIp("172.16.0.1")).toBe("private");
    expect(classifyIp("172.31.255.255")).toBe("private");
    expect(classifyIp("192.168.1.5")).toBe("private");
    expect(classifyIp("100.100.64.1")).toBe("private"); // CGNAT / tailnet
    expect(classifyIp("169.254.169.254")).toBe("metadata");
    expect(classifyIp("100.100.100.200")).toBe("metadata"); // alibaba
    expect(classifyIp("::1")).toBe("loopback");
    expect(classifyIp("fe80::1")).toBe("linklocal");
    expect(classifyIp("fd00::1")).toBe("private");
    expect(classifyIp("::ffff:127.0.0.1")).toBe("loopback"); // v4-mapped
  });

  it("treats routable addresses as public", () => {
    expect(classifyIp("8.8.8.8")).toBe("public");
    expect(classifyIp("172.32.0.1")).toBe("public"); // just outside 172.16/12
    expect(classifyIp("2606:4700:4700::1111")).toBe("public");
  });
});

describe("assertHostAllowed", () => {
  const resolveTo = (ip: string) => async () => [ip];

  it("permits a public address", async () => {
    await expect(
      assertHostAllowed("kavita.example", false, resolveTo("203.0.113.7")),
    ).resolves.toBeUndefined();
  });

  it("rejects loopback for a non-private source", async () => {
    await expect(
      assertHostAllowed("evil.example", false, resolveTo("127.0.0.1")),
    ).rejects.toMatchObject({ reason: "blocked-address" });
  });

  it("rejects link-local (169.254) for a non-private source", async () => {
    await expect(
      assertHostAllowed("evil.example", false, resolveTo("169.254.10.20")),
    ).rejects.toBeInstanceOf(SsrfError);
  });

  it("permits private ranges only when allowPrivate is set", async () => {
    await expect(
      assertHostAllowed("nas.lan", false, resolveTo("192.168.1.10")),
    ).rejects.toMatchObject({ reason: "blocked-address" });
    await expect(
      assertHostAllowed("nas.lan", true, resolveTo("192.168.1.10")),
    ).resolves.toBeUndefined();
  });

  it("rejects cloud metadata even for an allowPrivate source", async () => {
    await expect(
      assertHostAllowed("meta", true, resolveTo("169.254.169.254")),
    ).rejects.toMatchObject({ reason: "metadata" });
  });

  it("rejects an unresolvable host", async () => {
    await expect(
      assertHostAllowed("void.example", false, async () => []),
    ).rejects.toMatchObject({ reason: "unresolvable" });
  });

  it("classifies a resolved-away rebind (DNS -> private) as blocked", async () => {
    // A public-looking hostname that resolves to a private address is blocked.
    await expect(
      assertHostAllowed("public-name.example", false, resolveTo("10.0.0.5")),
    ).rejects.toMatchObject({ reason: "blocked-address" });
  });
});
