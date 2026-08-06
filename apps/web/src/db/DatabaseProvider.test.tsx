// @vitest-environment happy-dom

import type { Database } from "@libartus/data";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DatabaseProvider, useDeviceDb } from "./DatabaseProvider";
import type { DeviceDbBoot } from "./deviceDb";

afterEach(cleanup);

const fakeDb = {} as Database;

function DbConsumer() {
  const db = useDeviceDb();
  return <div>db-ready:{String(db === fakeDb)}</div>;
}

function bootOk(): Promise<DeviceDbBoot> {
  return Promise.resolve({ db: fakeDb, opfs: { ok: true }, applied: [] });
}

function bootFallback(): Promise<DeviceDbBoot> {
  return Promise.resolve({
    db: fakeDb,
    opfs: { ok: false, reason: "COOP/COEP missing — data will be lost." },
    applied: [],
  });
}

describe("DatabaseProvider", () => {
  it("shows a loading state before boot resolves", () => {
    render(
      <DatabaseProvider bootstrap={() => new Promise(() => {})}>
        <DbConsumer />
      </DatabaseProvider>,
    );
    expect(screen.getByRole("status").textContent).toContain("Opening library");
  });

  it("provides the db to consumers once ready", async () => {
    render(
      <DatabaseProvider bootstrap={bootOk}>
        <DbConsumer />
      </DatabaseProvider>,
    );
    await waitFor(() => expect(screen.getByText("db-ready:true")).toBeTruthy());
    // No persistence warning when OPFS is healthy.
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("surfaces a visible warning when OPFS is not persistent", async () => {
    render(
      <DatabaseProvider bootstrap={bootFallback}>
        <DbConsumer />
      </DatabaseProvider>,
    );
    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toContain("Storage not persistent");
      expect(alert.textContent).toContain("data will be lost");
    });
    // App still renders children against the in-memory fallback.
    expect(screen.getByText("db-ready:true")).toBeTruthy();
  });

  it("renders an error when boot rejects", async () => {
    render(
      <DatabaseProvider bootstrap={() => Promise.reject(new Error("boom"))}>
        <DbConsumer />
      </DatabaseProvider>,
    );
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("boom"),
    );
  });
});
