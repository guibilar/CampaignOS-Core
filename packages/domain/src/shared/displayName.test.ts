import { describe, expect, it } from "vitest";

import { normalizeDisplayText, truncateForMessage } from "./displayName";

describe("normalizeDisplayText", () => {
  it("trims ordinary whitespace like trim()", () => {
    expect(normalizeDisplayText("  Bob  ")).toBe("Bob");
  });

  it("treats invisible-only names as empty", () => {
    expect(normalizeDisplayText("​")).toBe("");
    expect(normalizeDisplayText("⁠ ㅤ")).toBe("");
    expect(normalizeDisplayText("‍")).toBe("");
  });

  it("drops format characters such as bidi overrides inside a name", () => {
    expect(normalizeDisplayText("Ali‮ce")).toBe("Alice");
    expect(normalizeDisplayText("Bo​b")).toBe("Bob");
  });

  it("keeps the joiners an emoji sequence needs", () => {
    const family = "\u{1F468}‍\u{1F469}‍\u{1F467}";
    expect(normalizeDisplayText(`Team ${family}`)).toBe(`Team ${family}`);
  });

  it("NFC-normalizes so composed and decomposed spellings match", () => {
    expect(normalizeDisplayText("José")).toBe("José");
  });

  it("turns control characters into spaces", () => {
    expect(normalizeDisplayText("a\tb\nc")).toBe("a b c");
  });
});

describe("truncateForMessage", () => {
  it("leaves short input alone and cuts long input", () => {
    expect(truncateForMessage("otherworld")).toBe("otherworld");
    expect(truncateForMessage("x".repeat(1000))).toBe(`${"x".repeat(60)}…`);
  });
});
