/**
 * Boots the device database once and hands it to the tree via context (M2-7).
 * Gates the app on boot so screens can assume a ready `Database`, and renders a
 * persistent warning banner when the OPFS guard says writes will not persist —
 * the visible surfacing the task requires instead of silent data loss.
 *
 * The `bootstrap` function is injectable so tests exercise the loading / ready /
 * warning / error branches without a live OPFS (impossible in the vitest env,
 * M2-2 OPEN).
 */

import type { Database } from "@endpaper/data";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from "react";
import { bootstrapDeviceDb, type DeviceDbBoot } from "./deviceDb";

type BootState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly boot: DeviceDbBoot }
  | { readonly status: "error"; readonly message: string };

const DatabaseContext = createContext<DeviceDbBoot | null>(null);

/** Access the booted device DB. Throws if used outside a ready provider. */
export function useDeviceDb(): Database {
  const boot = useContext(DatabaseContext);
  if (!boot) {
    throw new Error(
      "useDeviceDb must be used within a ready <DatabaseProvider>",
    );
  }
  return boot.db;
}

export interface DatabaseProviderProps {
  readonly children: ReactNode;
  /** Boot routine — overridable in tests. Default: real OPFS bootstrap. */
  readonly bootstrap?: () => Promise<DeviceDbBoot>;
}

export function DatabaseProvider({
  children,
  bootstrap = bootstrapDeviceDb,
}: DatabaseProviderProps) {
  const [state, setState] = useState<BootState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    bootstrap()
      .then((boot) => {
        if (!cancelled) setState({ status: "ready", boot });
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setState({
            status: "error",
            message: cause instanceof Error ? cause.message : String(cause),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [bootstrap]);

  if (state.status === "loading") {
    return (
      <p role="status" className="p-8 text-[var(--ep-muted)]">
        Opening library…
      </p>
    );
  }

  if (state.status === "error") {
    return (
      <p role="alert" className="p-8 text-red-600">
        Could not open the library database: {state.message}
      </p>
    );
  }

  const { opfs } = state.boot;
  return (
    <DatabaseContext.Provider value={state.boot}>
      {!opfs.ok && (
        <div
          role="alert"
          className="border-b border-amber-400 bg-amber-100 px-4 py-2 text-sm text-amber-900"
        >
          <strong className="font-semibold">Storage not persistent: </strong>
          {opfs.reason}
        </div>
      )}
      {children}
    </DatabaseContext.Provider>
  );
}
