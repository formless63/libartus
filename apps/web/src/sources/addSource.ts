/**
 * Add-source orchestration (M2-9, SPEC §8/§6.9/§10.2/§10.3).
 *
 * Turns a user-entered URL (+ optional creds) into a persisted `sources` row:
 *   1. §10.3 gate — a plain-HTTP source requires the explicit `allowHttp`
 *      opt-in; without it the add is BLOCKED (the UI shows the warning).
 *   2. Determine the source kind — from a preset when adding a one-tap preset,
 *      else via connectors auto-detect (`detectSource`, §6.9).
 *   3. Apply the D1 rule (`needsCredentials`): a source that needs auth is saved
 *      but its credential is NEVER persisted web-side (`authRef` stays null);
 *      the row is flagged so the UI shows "needs credentials (M5 proxy)".
 *   4. Persist the row (`allowHttp` / `allowRemoteImages` flags carried through).
 *
 * Dependency-injected (detect + persist + id/clock) so the whole decision tree
 * is unit-tested without a live network or DB. Credentials, when supplied, are
 * used ONLY to influence detection here and are dropped afterwards — never
 * logged, never written (§10.2).
 */

import type {
  SourceKind as ConnectorKind,
  DetectCredentials,
  DetectionResult,
  HttpClient,
} from "@endpaper/connectors";
import { detectSource } from "@endpaper/connectors";
import type { Database, NewSource } from "@endpaper/data";
import { upsertSource } from "@endpaper/data";
import {
  isPlainHttp,
  needsCredentials,
  toDataSourceKind,
} from "./sourceModel.js";

/** Outcome of an add-source attempt. */
export type AddSourceResult =
  | {
      readonly status: "added";
      readonly source: NewSource;
      readonly detection?: DetectionResult;
    }
  | {
      /** Saved, but authed browse is deferred to the M5 proxy (D1). */
      readonly status: "needs-credentials";
      readonly source: NewSource;
      readonly detection?: DetectionResult;
    }
  | {
      /** Refused: plain-HTTP origin without the §10.3 `allowHttp` opt-in. */
      readonly status: "blocked-http";
    }
  | {
      /** Auto-detect could not identify a book server / OPDS feed at the URL. */
      readonly status: "not-detected";
      readonly detection: DetectionResult;
    };

export interface AddSourceInput {
  readonly url: string;
  readonly name?: string;
  /**
   * Known kind for a one-tap preset (gutenberg / standard-ebooks). Omit for a
   * generic "add by URL", which runs auto-detect instead.
   */
  readonly presetKind?: ConnectorKind;
  /** Fixed row id for a preset (so re-adding is idempotent); else generated. */
  readonly presetId?: string;
  readonly allowHttp?: boolean;
  readonly allowRemoteImages?: boolean;
  /** Creds used only to steer detection; never persisted (§10.2). */
  readonly credentials?: DetectCredentials;
}

/** Injectable collaborators (real defaults; overridden in tests). */
export interface AddSourceDeps {
  readonly db: Database;
  readonly http: HttpClient;
  readonly detect?: typeof detectSource;
  readonly persist?: (db: Database, source: NewSource) => Promise<void>;
  readonly now?: () => number;
  readonly uuid?: () => string;
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

export async function addSource(
  input: AddSourceInput,
  deps: AddSourceDeps,
): Promise<AddSourceResult> {
  const baseUrl = trimSlash(input.url.trim());
  const allowHttp = input.allowHttp === true;

  // ── 1. §10.3: plain HTTP requires the explicit opt-in. ────────────────
  if (isPlainHttp(baseUrl) && !allowHttp) {
    return { status: "blocked-http" };
  }

  const detect = deps.detect ?? detectSource;
  const persist = deps.persist ?? upsertSource;
  const now = deps.now ?? Date.now;
  const uuid = deps.uuid ?? (() => crypto.randomUUID());

  // ── 2. Determine kind — preset (known) or auto-detect (§6.9). ─────────
  let kind: ConnectorKind;
  let detection: DetectionResult | undefined;
  if (input.presetKind) {
    kind = input.presetKind;
  } else {
    detection = await detect(deps.http, baseUrl, {
      credentials: input.credentials,
      allowHttp,
    });
    if (detection.kind === "unknown") {
      return { status: "not-detected", detection };
    }
    kind = detection.kind;
  }

  // ── 3 + 4. D1 needs-creds decision, then persist (secret NEVER stored). ─
  const requiresCreds = needsCredentials({
    kind,
    requiresAuth: detection?.requiresAuth,
  });

  const source: NewSource = {
    id: input.presetId ?? uuid(),
    kind: toDataSourceKind(kind),
    baseUrl,
    name: input.name?.trim() || baseUrl,
    // D1 / §10.2: the web client holds no secret — authRef stays null until the
    // M5 sync-server proxy owns credentials server-side.
    authRef: null,
    allowHttp,
    allowRemoteImages: input.allowRemoteImages === true,
    createdAt: now(),
  };

  await persist(deps.db, source);

  return requiresCreds
    ? { status: "needs-credentials", source, detection }
    : { status: "added", source, detection };
}
