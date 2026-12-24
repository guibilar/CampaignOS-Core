import { describe, expect, it } from "vitest";
import { ValidationError } from "../shared";
import { decodeDiceRollCursor, encodeDiceRollCursor } from "./DiceRollCursor";

describe("DiceRollCursor", () => {
  it("round-trips a tuple cursor", () => {
    const createdAt = new Date("2026-01-02T03:04:05.678Z");
    const encoded = encodeDiceRollCursor({ createdAt, id: "abc-123" });

    expect(encoded).toBe("2026-01-02T03:04:05.678Z|abc-123");
    expect(decodeDiceRollCursor(encoded)).toEqual({ createdAt, id: "abc-123" });
  });

  it("accepts a legacy bare timestamp with a null id", () => {
    expect(decodeDiceRollCursor("2026-01-02T03:04:05.678Z")).toEqual({
      createdAt: new Date("2026-01-02T03:04:05.678Z"),
      id: null,
    });
  });

  it.each([
    "",
    "not-a-date",
    "2026-01-02T03:04:05.678Z|",
    "x|abc",
    "a".repeat(81),
  ])("rejects %j", (value) => {
    expect(() => decodeDiceRollCursor(value)).toThrow(ValidationError);
  });
});

// Pinned against the codec as it stood before it was rebuilt on the shared
// keyset decoder: clients hold these strings, so the acceptance set may
// neither grow nor shrink.
describe("dice roll cursor acceptance set", () => {
  const ID_36 = "6f1a2b3c-4d5e-6f70-8192-a3b4c5d6e7f8";

  it.each([
    ["an emitted cursor", `2024-03-04T05:06:07.008Z|${ID_36}`],
    ["no fractional seconds", "2024-03-04T05:06:07Z|abc"],
    ["a numeric offset", "2024-03-04T05:06:07.008+02:00|abc"],
    ["a date-only timestamp", "2024-03-04|abc"],
    ["a bare year", "2024|abc"],
    ["underscore and dash ids", "2024-03-04T05:06:07.008Z|a_b-C9"],
    ["exactly 80 characters", `2024-03-04T05:06:07.008Z|${"a".repeat(55)}`],
    // No year bound here, unlike the chat cursor.
    ["year 10000", "+010000-01-01T00:00:00.000Z|abc"],
    ["year -1", "-000001-12-31T23:59:59.999Z|abc"],
  ])("accepts %s", (_label, value) => {
    const decoded = decodeDiceRollCursor(value);
    const separator = value.indexOf("|");

    expect(decoded.id).toBe(value.slice(separator + 1));
    expect(decoded.createdAt.getTime()).toBe(
      new Date(value.slice(0, separator)).getTime(),
    );
  });

  it.each([
    ["an ISO instant", "2024-03-04T05:06:07.008Z"],
    ["a date", "2024-03-04"],
    ["a bare year", "2024"],
    ["a numeric offset", "2024-03-04T05:06:07.008+02:00"],
    ["year 10000", "+010000-01-01T00:00:00.000Z"],
  ])("accepts a legacy bare timestamp (%s) with a null id", (_label, value) => {
    const decoded = decodeDiceRollCursor(value);

    expect(decoded.id).toBeNull();
    expect(decoded.createdAt.getTime()).toBe(new Date(value).getTime());
  });

  it.each([
    ["an empty string", ""],
    ["whitespace", "   "],
    ["81 characters", `2024-03-04T05:06:07.008Z|${"a".repeat(56)}`],
    [
      "a 64-character id past the cap",
      `2024-03-04T05:06:07.008Z|${"a".repeat(64)}`,
    ],
    ["an 81-character legacy value", "2".repeat(81)],
    ["a second separator", "2024-03-04T05:06:07.008Z|abc|def"],
    ["a leading separator", "|abc"],
    ["a blank timestamp", "   |abc"],
    ["an empty id", "2024-03-04T05:06:07.008Z|"],
    ["an impossible instant", "2026-13-45T99:99:99.000Z|abc"],
    ["an impossible legacy instant", "2026-13-45T99:99:99.000Z"],
    ["a bare id", ID_36],
    ["a dotted id", "2024-03-04T05:06:07.008Z|a.b"],
    ["a trailing newline", "2024-03-04T05:06:07.008Z|abc\n"],
  ])("rejects %s", (_label, value) => {
    expect(() => decodeDiceRollCursor(value)).toThrow(ValidationError);
    expect(() => decodeDiceRollCursor(value)).toThrow(
      "Malformed dice roll cursor.",
    );
  });

  it.each([
    "0000-01-01T00:00:00.000Z",
    "2024-03-04T05:06:07.008Z",
    "9999-12-31T23:59:59.999Z",
    "+010000-01-01T00:00:00.000Z",
  ])("round-trips %s byte for byte", (iso) => {
    const encoded = `${iso}|${ID_36}`;
    const decoded = decodeDiceRollCursor(encoded);

    expect(
      encodeDiceRollCursor({ createdAt: decoded.createdAt, id: ID_36 }),
    ).toBe(encoded);
  });
});
