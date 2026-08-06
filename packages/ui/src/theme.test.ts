import { describe, expect, it } from "vitest";
import { applyThemeVars, resolveTheme, THEME_VARS } from "./theme.js";

describe("resolveTheme", () => {
  it("passes concrete themes through unchanged", () => {
    expect(resolveTheme("light", false)).toBe("light");
    expect(resolveTheme("sepia", true)).toBe("sepia");
    expect(resolveTheme("gray", false)).toBe("gray");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("resolves system against the OS preference", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });
});

describe("applyThemeVars", () => {
  it("sets every CSS variable for the resolved theme", () => {
    const calls: Array<[string, string]> = [];
    const fakeElement = {
      style: {
        setProperty(prop: string, value: string) {
          calls.push([prop, value]);
        },
      },
    } as unknown as HTMLElement;

    applyThemeVars(fakeElement, "dark");

    expect(Object.fromEntries(calls)).toEqual(THEME_VARS.dark);
  });
});
