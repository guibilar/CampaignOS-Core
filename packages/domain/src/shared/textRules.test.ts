import { describe, expect, it } from "vitest";

import { ValidationError } from "./errors";
import {
  assertDisplayName,
  assertOptionalText,
  assertTypeLabel,
  MAX_DESCRIPTION_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_TYPE_LABEL_LENGTH,
} from "./textRules";

describe("textRules constants", () => {
  it("holds the maxima the aggregates have always used", () => {
    expect(MAX_DISPLAY_NAME_LENGTH).toBe(255);
    expect(MAX_DESCRIPTION_LENGTH).toBe(1000);
    expect(MAX_TYPE_LABEL_LENGTH).toBe(100);
  });
});

describe("assertDisplayName", () => {
  it("returns the normalized value", () => {
    expect(assertDisplayName("  Harrow\t", "Map name")).toBe("Harrow");
  });

  it("refuses an empty value", () => {
    expect(() => assertDisplayName("", "Campaign name")).toThrow(
      new ValidationError("Campaign name cannot be empty."),
    );
  });

  it("refuses a value that is only whitespace or invisible characters", () => {
    expect(() => assertDisplayName("   ", "Event title")).toThrow(
      "Event title cannot be empty.",
    );
    expect(() => assertDisplayName("​⁠", "Note title")).toThrow(
      "Note title cannot be empty.",
    );
  });

  it("accepts exactly the maximum and refuses one more", () => {
    expect(assertDisplayName("a".repeat(255), "Entity name")).toHaveLength(255);
    expect(() => assertDisplayName("a".repeat(256), "Entity name")).toThrow(
      new ValidationError("Entity name cannot exceed 255 characters."),
    );
  });

  it("measures the normalized value, not the raw one", () => {
    expect(assertDisplayName(` ${"a".repeat(255)} `, "Marker name")).toBe(
      "a".repeat(255),
    );
  });

  it("uses a custom maximum in the check and in the message", () => {
    expect(assertDisplayName("abc", "Label", 3)).toBe("abc");
    expect(() => assertDisplayName("abcd", "Label", 3)).toThrow(
      "Label cannot exceed 3 characters.",
    );
  });

  it("throws a ValidationError", () => {
    expect(() => assertDisplayName("", "Territory name")).toThrow(
      ValidationError,
    );
  });
});

describe("assertOptionalText", () => {
  it("lets null pass", () => {
    expect(() =>
      assertOptionalText(null, "Campaign description"),
    ).not.toThrow();
  });

  it("lets an empty or whitespace-only value pass", () => {
    expect(() => assertOptionalText("", "Entity description")).not.toThrow();
    expect(() => assertOptionalText("   ", "Entity description")).not.toThrow();
  });

  it("accepts exactly the maximum and refuses one more", () => {
    expect(() =>
      assertOptionalText("a".repeat(1000), "Event description"),
    ).not.toThrow();
    expect(() =>
      assertOptionalText("a".repeat(1001), "Event description"),
    ).toThrow(
      new ValidationError("Event description cannot exceed 1000 characters."),
    );
  });

  it("measures the value as given, without a trim", () => {
    expect(() =>
      assertOptionalText(`${"a".repeat(1000)} `, "Marker description"),
    ).toThrow("Marker description cannot exceed 1000 characters.");
  });

  it("uses a custom maximum in the check and in the message", () => {
    expect(() => assertOptionalText("abcd", "Counter description", 3)).toThrow(
      "Counter description cannot exceed 3 characters.",
    );
  });
});

describe("assertTypeLabel", () => {
  it("returns the trimmed value", () => {
    expect(assertTypeLabel("  Guild ", "Entity type")).toBe("Guild");
  });

  it("refuses an empty or whitespace-only value", () => {
    expect(() => assertTypeLabel("", "Entity type")).toThrow(
      new ValidationError("Entity type is required."),
    );
    expect(() => assertTypeLabel("  ", "Relationship type")).toThrow(
      "Relationship type is required.",
    );
  });

  it("accepts exactly the maximum and refuses one more", () => {
    expect(assertTypeLabel("a".repeat(100), "Territory type")).toHaveLength(
      100,
    );
    expect(() => assertTypeLabel("a".repeat(101), "Territory type")).toThrow(
      new ValidationError("Territory type is too long."),
    );
  });

  it("measures the trimmed value", () => {
    expect(assertTypeLabel(` ${"a".repeat(100)} `, "Entity type")).toBe(
      "a".repeat(100),
    );
  });

  it("uses plain trim, so an invisible character still counts", () => {
    expect(assertTypeLabel("​", "Entity type")).toBe("​");
  });

  it("uses a custom maximum", () => {
    expect(() => assertTypeLabel("abcd", "Kind", 3)).toThrow(
      "Kind is too long.",
    );
  });
});
