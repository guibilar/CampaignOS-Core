import { describe, expect, it } from "vitest";
import { describeDuration, formatDuration, parseDuration } from "./duration";

describe("formatDuration", () => {
  it.each([
    [0, "0:00"],
    [5, "0:05"],
    [65, "1:05"],
    [425, "7:05"],
    [599, "9:59"],
    [3600, "1:00:00"],
    [3661, "1:01:01"],
    [86_399, "23:59:59"],
  ])("formats %i seconds as %s", (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected);
  });

  it("floors fractional seconds so the final second reads 0:00 throughout", () => {
    expect(formatDuration(0.9)).toBe("0:00");
    expect(formatDuration(59.6)).toBe("0:59");
  });

  it("shows an overrun countdown as negative", () => {
    expect(formatDuration(-12)).toBe("-0:12");
    expect(formatDuration(-90)).toBe("-1:30");
  });

  it("does not sign the first fraction of a second past zero", () => {
    expect(formatDuration(-0.4)).toBe("0:00");
  });
});

describe("describeDuration", () => {
  it.each([
    [0, "0 seconds"],
    [1, "1 second"],
    [65, "1 minute 5 seconds"],
    [120, "2 minutes"],
    [3661, "1 hour 1 minute 1 second"],
  ])("describes %i seconds as %s", (seconds, expected) => {
    expect(describeDuration(seconds)).toBe(expected);
  });

  it("marks an overrun", () => {
    expect(describeDuration(-30)).toBe("30 seconds over");
  });

  it("does not call a sub-second overrun one", () => {
    expect(describeDuration(-0.4)).toBe("0 seconds");
  });
});

describe("parseDuration", () => {
  it.each([
    ["90", 90],
    ["0", 0],
    ["1:30", 90],
    ["10:00", 600],
    ["1:05:00", 3900],
    ["  2:00  ", 120],
  ])("parses %s as %i seconds", (input, expected) => {
    expect(parseDuration(input)).toBe(expected);
  });

  it.each([
    ["", "empty"],
    ["abc", "not a number"],
    ["1:75", "a sub-unit over 59 is a typo, not 135 seconds"],
    ["-5", "negative"],
    ["1.5", "fractional"],
    ["1:2:3:4", "too many segments"],
    ["1:", "empty seconds segment, not 60"],
    ["1::30", "empty middle segment"],
    [":", "no number at all"],
    ["1e2", "exponent notation"],
    ["0x1F", "hex literal"],
  ])("rejects %s (%s)", (input) => {
    expect(parseDuration(input)).toBeNull();
  });
});
