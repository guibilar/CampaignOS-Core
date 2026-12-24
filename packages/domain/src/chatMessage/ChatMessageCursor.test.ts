import { describe, expect, it } from "vitest";
import { ValidationError } from "../shared";
import {
  compareChatMessageCursors,
  decodeChatMessageCursor,
  encodeChatMessageCursor,
} from "./ChatMessageCursor";

describe("chat message cursor", () => {
  it("round-trips a cursor through encode/decode", () => {
    const cursor = {
      createdAt: new Date("2024-03-04T05:06:07.008Z"),
      id: "6f1a2b3c-4d5e-6f70-8192-a3b4c5d6e7f8",
    };

    expect(decodeChatMessageCursor(encodeChatMessageCursor(cursor))).toEqual(
      cursor,
    );
  });

  it("encodes millisecond precision, which is what the tiebreak depends on", () => {
    expect(
      encodeChatMessageCursor({
        createdAt: new Date("2024-03-04T05:06:07.008Z"),
        id: "abc",
      }),
    ).toBe("2024-03-04T05:06:07.008Z|abc");
  });

  it.each([
    ["no separator", "2024-03-04T05:06:07.008Z"],
    ["empty id", "2024-03-04T05:06:07.008Z|"],
    ["blank id", "2024-03-04T05:06:07.008Z|   "],
    ["unparseable timestamp", "not-a-date|abc"],
    ["empty string", ""],
    ["an oversized id", `2024-03-04T05:06:07.008Z|${"a".repeat(5_000)}`],
    ["an id with stray characters", "2024-03-04T05:06:07.008Z|a b;c"],
    ["a year past 9999", "+010000-01-01T00:00:00.000Z|abc"],
    ["a negative year", "-000001-01-01T00:00:00.000Z|abc"],
  ])("rejects a malformed cursor (%s)", (_label, value) => {
    expect(() => decodeChatMessageCursor(value)).toThrow(
      "Malformed chat cursor.",
    );
  });
});

describe("compareChatMessageCursors", () => {
  const at = (iso: string, id: string) => ({ createdAt: new Date(iso), id });

  it("orders by timestamp first", () => {
    expect(
      compareChatMessageCursors(
        at("2024-01-01T00:00:00.000Z", "z"),
        at("2024-01-01T00:00:01.000Z", "a"),
      ),
    ).toBeLessThan(0);
  });

  it("breaks a tie on the id", () => {
    expect(
      compareChatMessageCursors(
        at("2024-01-01T00:00:00.000Z", "a"),
        at("2024-01-01T00:00:00.000Z", "b"),
      ),
    ).toBeLessThan(0);
  });

  it("is zero for the same position", () => {
    expect(
      compareChatMessageCursors(
        at("2024-01-01T00:00:00.000Z", "a"),
        at("2024-01-01T00:00:00.000Z", "a"),
      ),
    ).toBe(0);
  });
});

// Pinned against the codec as it stood before it was rebuilt on the shared
// keyset decoder: clients hold these strings, so the acceptance set may
// neither grow nor shrink.
describe("chat cursor acceptance set", () => {
  const ID_36 = "6f1a2b3c-4d5e-6f70-8192-a3b4c5d6e7f8";

  it.each([
    ["an emitted cursor", `2024-03-04T05:06:07.008Z|${ID_36}`],
    ["no fractional seconds", "2024-03-04T05:06:07Z|abc"],
    ["a numeric offset", "2024-03-04T05:06:07.008+02:00|abc"],
    ["a date-only timestamp", "2024-03-04|abc"],
    ["a bare year", "2024|abc"],
    ["year 0000", "0000-01-01T00:00:00.000Z|abc"],
    ["year 9999", "9999-12-31T23:59:59.999Z|abc"],
    ["underscore and dash ids", "2024-03-04T05:06:07.008Z|a_b-C9"],
    ["exactly 80 characters", `2024-03-04T05:06:07.008Z|${"a".repeat(55)}`],
  ])("accepts %s", (_label, value) => {
    const decoded = decodeChatMessageCursor(value);
    const separator = value.indexOf("|");

    expect(decoded.id).toBe(value.slice(separator + 1));
    expect(decoded.createdAt.getTime()).toBe(
      new Date(value.slice(0, separator)).getTime(),
    );
  });

  it.each([
    ["81 characters", `2024-03-04T05:06:07.008Z|${"a".repeat(56)}`],
    [
      "a 64-character id past the cap",
      `2024-03-04T05:06:07.008Z|${"a".repeat(64)}`,
    ],
    ["a second separator", "2024-03-04T05:06:07.008Z|abc|def"],
    ["a leading separator", "|abc"],
    ["a blank timestamp", "   |abc"],
    ["an impossible instant", "2026-13-45T99:99:99.000Z|abc"],
    ["a bare id", ID_36],
    ["a legacy bare timestamp", "2024-03-04T05:06:07.008Z"],
    ["a dotted id", "2024-03-04T05:06:07.008Z|a.b"],
    ["a trailing newline", "2024-03-04T05:06:07.008Z|abc\n"],
    ["year 10000", "+010000-01-01T00:00:00.000Z|abc"],
    ["year -1", "-000001-12-31T23:59:59.999Z|abc"],
  ])("rejects %s", (_label, value) => {
    expect(() => decodeChatMessageCursor(value)).toThrow(ValidationError);
    expect(() => decodeChatMessageCursor(value)).toThrow(
      "Malformed chat cursor.",
    );
  });

  it.each([
    "0000-01-01T00:00:00.000Z",
    "1970-01-01T00:00:00.000Z",
    "2024-03-04T05:06:07.008Z",
    "9999-12-31T23:59:59.999Z",
  ])("round-trips %s byte for byte", (iso) => {
    const encoded = `${iso}|${ID_36}`;

    expect(encodeChatMessageCursor(decodeChatMessageCursor(encoded))).toBe(
      encoded,
    );
  });
});
