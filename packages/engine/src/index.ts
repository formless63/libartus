/**
 * @endpaper/engine — foliate-js/pdf.js hosts, panelizer, sandboxed iframe
 * management. Framework-free: no React, no imports from ui/connectors/data.
 */

/** Locator payload emitted on relocation; grows in M1 (SPEC §5.1). */
export interface Relocation {
  /** EPUB CFI or engine-specific locator string. */
  locator: string;
  /** 0..1 progress fraction within the publication. */
  fraction: number;
}

export const ENGINE_VERSION = "0.0.0";
