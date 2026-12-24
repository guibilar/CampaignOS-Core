import { describe, expect, it } from "vitest";

import { safeNextPath } from "./nextParam";

const ORIGIN = "https://app.example";
const next = (value: string | null) => safeNextPath(value, ORIGIN);

describe("safeNextPath", () => {
  it("accepts ordinary root-relative in-app paths", () => {
    expect(next("/")).toBe("/");
    expect(next("/campaigns/1")).toBe("/campaigns/1");
    expect(next("/campaigns/1?tab=notes#top")).toBe(
      "/campaigns/1?tab=notes#top",
    );
  });

  it("rejects null and empty values", () => {
    expect(next(null)).toBeNull();
    expect(next("")).toBeNull();
  });

  it("rejects absolute off-site URLs", () => {
    expect(next("https://evil.com")).toBeNull();
    expect(next("http://evil.com")).toBeNull();
    expect(next("javascript:alert(1)")).toBeNull();
  });

  it("rejects protocol-relative URLs", () => {
    // `//evil.com` starts with "/" but the browser navigates off-site.
    expect(next("//evil.com")).toBeNull();
    expect(next("//evil.com/path")).toBeNull();
  });

  it("rejects the backslash protocol-relative variant", () => {
    // Browsers normalize `/\` (and `\/`) to `//`, so `/\evil.com` is an
    // off-site redirect too.
    expect(next("/\\evil.com")).toBeNull();
    expect(next("/\\/evil.com")).toBeNull();
  });

  it("rejects tab and newline smuggling, which the URL parser strips", () => {
    // new URL("/\t/evil.com", base) resolves to https://evil.com/ — the
    // parser removes ASCII tab/LF/CR before it ever sees the slashes.
    expect(next("/\t/evil.com")).toBeNull();
    expect(next("/\n/evil.com")).toBeNull();
    expect(next("/\r/evil.com/login")).toBeNull();
    expect(next("/\n\\evil.com")).toBeNull();
  });

  it("returns the resolved path rather than the raw value", () => {
    expect(next("/campaigns/../dashboard")).toBe("/dashboard");
  });
});
