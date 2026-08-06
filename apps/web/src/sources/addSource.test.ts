import type { DetectionResult, HttpClient } from "@libartus/connectors";
import type { Database, NewSource } from "@libartus/data";
import { describe, expect, it, vi } from "vitest";
import { type AddSourceDeps, addSource } from "./addSource";

const fakeDb = {} as Database;
const noHttp = {} as HttpClient;

/** A persist mock typed with the real (db, source) signature so calls are readable. */
function persistMock() {
  return vi.fn((_db: Database, _source: NewSource) => Promise.resolve());
}

function deps(over: Partial<AddSourceDeps> = {}): AddSourceDeps {
  return {
    db: fakeDb,
    http: noHttp,
    persist: persistMock(),
    now: () => 1000,
    uuid: () => "generated-id",
    ...over,
  };
}

describe("addSource — §10.3 plain-HTTP gate", () => {
  it("blocks a plain-HTTP source without the allowHttp opt-in", async () => {
    const persist = persistMock();
    const res = await addSource(
      { url: "http://box.local:5000", presetKind: "opds" },
      deps({ persist }),
    );
    expect(res.status).toBe("blocked-http");
    expect(persist).not.toHaveBeenCalled();
  });

  it("allows plain HTTP once opted in, and records the flag", async () => {
    const res = await addSource(
      { url: "http://box.local:5000", presetKind: "opds", allowHttp: true },
      deps(),
    );
    expect(res.status).toBe("added");
    if (res.status === "added") expect(res.source.allowHttp).toBe(true);
  });
});

describe("addSource — presets", () => {
  it("adds Gutenberg as an anonymous, ready OPDS source", async () => {
    const persist = persistMock();
    const res = await addSource(
      {
        url: "https://www.gutenberg.org/ebooks.opds/",
        name: "Project Gutenberg",
        presetKind: "gutenberg",
        presetId: "gutenberg",
      },
      deps({ persist }),
    );
    expect(res.status).toBe("added");
    const row = persist.mock.calls[0]?.[1] as NewSource;
    expect(row.id).toBe("gutenberg");
    expect(row.kind).toBe("opds");
    expect(row.authRef).toBeNull();
  });

  it("adds Standard Ebooks in the needs-credentials state, storing NO secret", async () => {
    const persist = persistMock();
    const res = await addSource(
      {
        url: "https://standardebooks.org/feeds/opds",
        presetKind: "standard-ebooks",
        presetId: "standard-ebooks",
        // Even if a credential is offered, D1 forbids persisting it web-side.
        credentials: {
          basic: { username: "patron@example.com", password: "" },
        },
      },
      deps({ persist }),
    );
    expect(res.status).toBe("needs-credentials");
    const row = persist.mock.calls[0]?.[1] as NewSource;
    expect(row.authRef).toBeNull();
    // The secret never reaches the persisted row.
    expect(JSON.stringify(row)).not.toContain("patron@example.com");
  });
});

describe("addSource — auto-detect (§6.9)", () => {
  it("uses detection kind and flags an authed OPDS feed as needs-credentials", async () => {
    const detection: DetectionResult = {
      kind: "opds",
      baseUrl: "https://feed.example",
      requiresAuth: true,
      credentialsSent: false,
    };
    const detect = vi.fn(async () => detection);
    const res = await addSource(
      { url: "https://feed.example/" },
      deps({ detect }),
    );
    expect(detect).toHaveBeenCalled();
    expect(res.status).toBe("needs-credentials");
  });

  it("adds an open OPDS feed directly", async () => {
    const detect = vi.fn(
      async (): Promise<DetectionResult> => ({
        kind: "opds",
        baseUrl: "https://open.example",
        credentialsSent: false,
      }),
    );
    const res = await addSource(
      { url: "https://open.example" },
      deps({ detect }),
    );
    expect(res.status).toBe("added");
  });

  it("reports not-detected when the probe finds nothing", async () => {
    const detect = vi.fn(
      async (): Promise<DetectionResult> => ({
        kind: "unknown",
        baseUrl: "https://nothing.example",
        credentialsSent: false,
      }),
    );
    const persist = persistMock();
    const res = await addSource(
      { url: "https://nothing.example" },
      deps({ detect, persist }),
    );
    expect(res.status).toBe("not-detected");
    expect(persist).not.toHaveBeenCalled();
  });
});
