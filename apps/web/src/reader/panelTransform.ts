/**
 * Panel-mode visual layer math (SPEC §8; M4-4b).
 *
 * The engine's PanelHost computes ALL geometry and emits a {@link PanelRelocation}
 * whose `rect` is normalised (0..1) to the rendered comic page. This UI layer does
 * exactly one thing with it: derive a CSS transform that brings that rect to fill
 * the viewport. No panelizing, no engine internals — pure arithmetic on a rect and
 * a viewport size, kept here so it can be unit-tested without a DOM (SPEC §8
 * "CSS transform on the page canvas").
 *
 * Model: the transformed element fills the viewport with `transform-origin: 0 0`,
 * so the page box equals the viewport box and `rect` scales by it directly. Under
 * `transform: translate(tx,ty) scale(s)` a local point p maps to `p*s + t`; we pick
 * `s` so the panel fits without cropping (min of the two axis ratios) and `t` so the
 * panel's centre lands at the viewport centre. A full-page rect ({0,0,1,1}) — which
 * the engine also emits for `fullPage` and `fallback:'full-page'` splash pages —
 * yields the identity transform, so those cases render the whole page with no broken
 * zoom, for free.
 */

import type { PanelRect, ReadingMode } from "@libartus/engine";

/** CSS transition applied to the page while animating between panels. */
export const PANEL_TRANSITION_MS = 250;

/** Constant transform-origin the derivation assumes (page box top-left). */
export const PANEL_TRANSFORM_ORIGIN = "0 0";

/** Guards against a degenerate (zero-area) rect producing a non-finite scale. */
const MIN_EXTENT = 1e-4;

/** Rendered viewport (the page box the normalised rect scales against), in px. */
export interface Viewport {
  readonly width: number;
  readonly height: number;
}

/** A scale + translate, ready to serialise into a CSS `transform`. */
export interface PanelTransform {
  readonly scale: number;
  readonly translateX: number;
  readonly translateY: number;
}

/**
 * Derive the transform that brings `rect` (normalised 0..1) to fill `viewport`,
 * centred and uncropped. Identity for a full-page rect.
 */
export function panelTransform(
  rect: PanelRect,
  viewport: Viewport,
): PanelTransform {
  const w = Math.max(rect.width, MIN_EXTENT);
  const h = Math.max(rect.height, MIN_EXTENT);
  const scale = Math.min(1 / w, 1 / h);
  // Panel centre in the (unscaled) page box, which fills the viewport.
  const cx = (rect.x + rect.width / 2) * viewport.width;
  const cy = (rect.y + rect.height / 2) * viewport.height;
  return {
    scale,
    translateX: viewport.width / 2 - scale * cx,
    translateY: viewport.height / 2 - scale * cy,
  };
}

/** Serialise a {@link PanelTransform} to a CSS `transform` value. */
export function panelTransformCss(t: PanelTransform): string {
  return `translate(${t.translateX}px, ${t.translateY}px) scale(${t.scale})`;
}

/**
 * CSS `transition` for the page element. `prefers-reduced-motion` is respected
 * globally (SPEC §8): when set, there is NO animation — the page jumps to the
 * next panel.
 */
export function panelTransition(reducedMotion: boolean): string {
  return reducedMotion ? "none" : `transform ${PANEL_TRANSITION_MS}ms ease`;
}

/**
 * Map a physical screen side to a panel-nav direction for the given reading
 * mode (SPEC §8 mirrored tap-zones). LTR: right advances; RTL mirrors it.
 */
export function panelZoneDirection(
  side: "left" | "right",
  mode: ReadingMode,
): "next" | "prev" {
  const forward = mode === "rtl" ? "left" : "right";
  return side === forward ? "next" : "prev";
}
