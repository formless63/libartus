import type { PanelRect } from "@libartus/engine";
import { describe, expect, it } from "vitest";
import {
  PANEL_TRANSITION_MS,
  panelTransform,
  panelTransformCss,
  panelTransition,
  panelZoneDirection,
} from "./panelTransform";

const VIEWPORT = { width: 1000, height: 800 };

describe("panelTransform", () => {
  it("is the identity for a full-page rect (fullPage / splash fallback)", () => {
    const full: PanelRect = { x: 0, y: 0, width: 1, height: 1 };
    const t = panelTransform(full, VIEWPORT);
    expect(t).toEqual({ scale: 1, translateX: 0, translateY: 0 });
    expect(panelTransformCss(t)).toBe("translate(0px, 0px) scale(1)");
  });

  it("scales a top-left quadrant panel to fill the viewport from the origin", () => {
    const rect: PanelRect = { x: 0, y: 0, width: 0.5, height: 0.5 };
    const t = panelTransform(rect, VIEWPORT);
    expect(t.scale).toBe(2);
    // Top-left panel is already at the origin, so no translation is needed.
    expect(t.translateX).toBe(0);
    expect(t.translateY).toBe(0);
  });

  it("translates a bottom-right quadrant panel back to the origin", () => {
    const rect: PanelRect = { x: 0.5, y: 0.5, width: 0.5, height: 0.5 };
    const t = panelTransform(rect, VIEWPORT);
    expect(t.scale).toBe(2);
    expect(t.translateX).toBe(-1000);
    expect(t.translateY).toBe(-800);
  });

  it("fits without cropping (min axis ratio) and centres the letterboxed axis", () => {
    // Wide, short panel: fills width (ratio 2), letterboxed vertically.
    const rect: PanelRect = { x: 0.25, y: 0.25, width: 0.5, height: 0.25 };
    const t = panelTransform(rect, VIEWPORT);
    expect(t.scale).toBe(2); // min(1/0.5, 1/0.25) = min(2, 4)
    expect(t.translateX).toBe(-500);
    expect(t.translateY).toBe(-200);
  });

  it("stays finite for a degenerate zero-area rect", () => {
    const rect: PanelRect = { x: 0, y: 0, width: 0, height: 0 };
    const t = panelTransform(rect, VIEWPORT);
    expect(Number.isFinite(t.scale)).toBe(true);
    expect(Number.isFinite(t.translateX)).toBe(true);
    expect(Number.isFinite(t.translateY)).toBe(true);
  });
});

describe("panelTransition (prefers-reduced-motion, SPEC §8)", () => {
  it("animates the transform when motion is allowed", () => {
    expect(panelTransition(false)).toBe(
      `transform ${PANEL_TRANSITION_MS}ms ease`,
    );
  });

  it("jump-cuts (no transition) when reduced motion is set", () => {
    expect(panelTransition(true)).toBe("none");
  });
});

describe("panelZoneDirection (mirrored tap-zones, SPEC §8)", () => {
  it("advances on the right zone in LTR", () => {
    expect(panelZoneDirection("right", "ltr")).toBe("next");
    expect(panelZoneDirection("left", "ltr")).toBe("prev");
  });

  it("mirrors the zones in RTL", () => {
    expect(panelZoneDirection("right", "rtl")).toBe("prev");
    expect(panelZoneDirection("left", "rtl")).toBe("next");
  });
});
