/**
 * One-tap source presets (M2-9, SPEC §6.7/§6.8).
 *
 * Builds {@link AddSourceInput}s from the connectors preset descriptors so the
 * add-source flow adds them with the same `addSource` path as a manual URL:
 *
 *  - Gutenberg — keyless anonymous OPDS; adds cleanly and browses immediately.
 *  - Standard Ebooks — its whole feed is HTTP-Basic-gated now (no anonymous
 *    subset), so it lands in the D1 "needs credentials (M5 proxy)" state.
 */

import { gutenbergSource, standardEbooksSource } from "@endpaper/connectors";
import type { AddSourceInput } from "./addSource.js";

export interface SourcePreset {
  readonly id: string;
  readonly label: string;
  /** True when adding it yields the D1 needs-credentials state (SE). */
  readonly needsCredentials: boolean;
  readonly input: AddSourceInput;
}

export const SOURCE_PRESETS: readonly SourcePreset[] = [
  (() => {
    const s = gutenbergSource();
    return {
      id: s.id,
      label: s.name ?? "Project Gutenberg",
      needsCredentials: false,
      input: {
        url: s.baseUrl,
        name: s.name,
        presetKind: s.kind,
        presetId: s.id,
      },
    };
  })(),
  (() => {
    const s = standardEbooksSource();
    return {
      id: s.id,
      label: s.name ?? "Standard Ebooks",
      needsCredentials: true,
      input: {
        url: s.baseUrl,
        name: s.name,
        presetKind: s.kind,
        presetId: s.id,
      },
    };
  })(),
];
