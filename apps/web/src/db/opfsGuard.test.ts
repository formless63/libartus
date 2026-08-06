import { describe, expect, it } from "vitest";
import {
  checkOpfs,
  type OpfsEnvironment,
  readOpfsEnvironment,
} from "./opfsGuard";

const ISOLATED: OpfsEnvironment = {
  crossOriginIsolated: true,
  hasStorageDirectory: true,
  hasSharedArrayBuffer: true,
};

describe("checkOpfs", () => {
  it("passes when isolated with SAB and OPFS", () => {
    expect(checkOpfs(ISOLATED)).toEqual({ ok: true });
  });

  it("fails, citing COOP/COEP, when not cross-origin isolated", () => {
    const status = checkOpfs({ ...ISOLATED, crossOriginIsolated: false });
    expect(status.ok).toBe(false);
    if (!status.ok) expect(status.reason).toMatch(/COOP\/COEP/);
  });

  it("fails when SharedArrayBuffer is missing", () => {
    const status = checkOpfs({ ...ISOLATED, hasSharedArrayBuffer: false });
    expect(status.ok).toBe(false);
    if (!status.ok) expect(status.reason).toMatch(/SharedArrayBuffer/);
  });

  it("fails when OPFS is unavailable", () => {
    const status = checkOpfs({ ...ISOLATED, hasStorageDirectory: false });
    expect(status.ok).toBe(false);
    if (!status.ok) expect(status.reason).toMatch(/Origin Private File System/);
  });
});

describe("readOpfsEnvironment", () => {
  it("reads a fake globals snapshot without touching real OPFS", () => {
    const fakeGlobals = {
      crossOriginIsolated: true,
      SharedArrayBuffer: () => {},
      navigator: { storage: { getDirectory: () => Promise.resolve({}) } },
    } as unknown as typeof globalThis;

    const env = readOpfsEnvironment(fakeGlobals);
    expect(env).toEqual({
      crossOriginIsolated: true,
      hasStorageDirectory: true,
      hasSharedArrayBuffer: true,
    });
  });

  it("reports everything false for a bare environment", () => {
    const bare = {
      crossOriginIsolated: false,
      navigator: {},
    } as unknown as typeof globalThis;
    const env = readOpfsEnvironment(bare);
    expect(env.crossOriginIsolated).toBe(false);
    expect(env.hasStorageDirectory).toBe(false);
  });
});
