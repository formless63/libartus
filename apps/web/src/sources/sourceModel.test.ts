import { describe, expect, it } from "vitest";
import { isPlainHttp, needsCredentials, toDataSourceKind } from "./sourceModel";

describe("toDataSourceKind", () => {
  it("passes native kinds through", () => {
    expect(toDataSourceKind("kavita")).toBe("kavita");
    expect(toDataSourceKind("komga")).toBe("komga");
  });
  it("collapses OPDS-flavored kinds (incl. presets) to opds", () => {
    expect(toDataSourceKind("opds")).toBe("opds");
    expect(toDataSourceKind("gutenberg")).toBe("opds");
    expect(toDataSourceKind("standard-ebooks")).toBe("opds");
  });
});

describe("needsCredentials (D1)", () => {
  it("Gutenberg is anonymous", () => {
    expect(needsCredentials({ kind: "gutenberg" })).toBe(false);
  });
  it("Standard Ebooks always needs creds (whole feed behind Basic)", () => {
    expect(needsCredentials({ kind: "standard-ebooks" })).toBe(true);
  });
  it("native servers need creds (no web proxy until M5)", () => {
    expect(needsCredentials({ kind: "kavita" })).toBe(true);
    expect(needsCredentials({ kind: "komga" })).toBe(true);
  });
  it("plain OPDS needs creds only when a probe saw 401/403", () => {
    expect(needsCredentials({ kind: "opds" })).toBe(false);
    expect(needsCredentials({ kind: "opds", requiresAuth: false })).toBe(false);
    expect(needsCredentials({ kind: "opds", requiresAuth: true })).toBe(true);
  });
});

describe("isPlainHttp", () => {
  it("is true only for http:// origins", () => {
    expect(isPlainHttp("http://box.local:5000")).toBe(true);
    expect(isPlainHttp("https://standardebooks.org/feeds/opds")).toBe(false);
    expect(isPlainHttp("not a url")).toBe(false);
  });
});
