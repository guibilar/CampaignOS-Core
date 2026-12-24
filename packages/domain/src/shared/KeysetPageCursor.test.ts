import { describe, expect, it } from "vitest";
import {
  KEYSET_CURSOR_MAX_ENCODED_LENGTH,
  KeysetPageCursor,
  compareKeysetPositions,
  encodeKeysetPosition,
  parseKeysetPosition,
} from "./KeysetPageCursor";
import { NotePageCursor } from "../note/NotePageCursor";
import { RelationshipPageCursor } from "../relationship/RelationshipPageCursor";

describe("KeysetPageCursor", () => {
  const position = {
    createdAt: new Date("2026-03-04T05:06:07.089Z"),
    id: "0b6f7c1e-8a5d-4a8e-9a43-3f3e2c1d0b9a",
  };

  it("round-trips a position", () => {
    expect(
      KeysetPageCursor.tryDecode(KeysetPageCursor.encode(position)),
    ).toEqual(position);
  });

  it("reads a bare id as not-a-cursor", () => {
    expect(KeysetPageCursor.tryDecode(position.id)).toBeNull();
  });

  it("refuses a well-shaped but impossible instant", () => {
    expect(() =>
      KeysetPageCursor.tryDecode("2026-13-45T99:99:99.000Z|abc"),
    ).toThrow("Invalid pagination cursor");
  });

  it("is the one codec behind the note and relationship cursors", () => {
    expect(NotePageCursor.encode(position)).toBe(
      KeysetPageCursor.encode(position),
    );
    expect(
      RelationshipPageCursor.tryDecode(NotePageCursor.encode(position)),
    ).toEqual(position);
  });
});

// Pinned against tryDecode as it stood before the chat and dice cursors were
// rebuilt on the same decoder.
describe("KeysetPageCursor acceptance set", () => {
  it.each([
    ["three fractional digits", "2026-03-04T05:06:07.089Z|abc"],
    ["one fractional digit", "2026-03-04T05:06:07.1Z|abc"],
    ["no fractional seconds", "2026-03-04T05:06:07Z|abc"],
    // No length cap of its own: 24 + 1 + 64 = 89 characters.
    ["a 64-character id", `2026-03-04T05:06:07.089Z|${"a".repeat(64)}`],
  ])("decodes %s", (_label, value) => {
    const separator = value.indexOf("|");

    expect(KeysetPageCursor.tryDecode(value)).toEqual({
      createdAt: new Date(value.slice(0, separator)),
      id: value.slice(separator + 1),
    });
  });

  it.each([
    ["an empty string", ""],
    ["a numeric offset", "2026-03-04T05:06:07.089+02:00|abc"],
    ["a date-only timestamp", "2026-03-04|abc"],
    ["four fractional digits", "2026-03-04T05:06:07.0891Z|abc"],
    ["an expanded year", "+010000-01-01T00:00:00.000Z|abc"],
    ["a 65-character id", `2026-03-04T05:06:07.089Z|${"a".repeat(65)}`],
    ["an empty id", "2026-03-04T05:06:07.089Z|"],
    ["a second separator", "2026-03-04T05:06:07.089Z|abc|def"],
    ["a dotted id", "2026-03-04T05:06:07.089Z|a.b"],
    ["a trailing newline", "2026-03-04T05:06:07.089Z|abc\n"],
    ["a legacy bare timestamp", "2026-03-04T05:06:07.089Z"],
  ])("reads %s as not-a-cursor", (_label, value) => {
    expect(KeysetPageCursor.tryDecode(value)).toBeNull();
  });
});

describe("parseKeysetPosition", () => {
  const ISO = "2026-03-04T05:06:07.089Z";
  const position = { createdAt: new Date(ISO), id: "abc" };

  it("encodes `<iso>|<id>` and decodes it back under either timestamp rule", () => {
    const encoded = encodeKeysetPosition(position);

    expect(encoded).toBe(`${ISO}|abc`);
    expect(parseKeysetPosition(encoded, { timestamp: "iso" })).toEqual({
      kind: "position",
      position,
    });
    expect(parseKeysetPosition(encoded, { timestamp: "lenient" })).toEqual({
      kind: "position",
      position,
    });
  });

  it("reads a loose timestamp only when asked to", () => {
    expect(parseKeysetPosition("2026-03-04|abc", { timestamp: "iso" })).toEqual(
      { kind: "not-a-cursor" },
    );
    expect(
      parseKeysetPosition("2026-03-04|abc", { timestamp: "lenient" }),
    ).toEqual({
      kind: "position",
      position: { createdAt: new Date("2026-03-04"), id: "abc" },
    });
  });

  it.each([
    ["no separator", ISO],
    ["an empty id", `${ISO}|`],
    ["a second separator", `${ISO}|a|b`],
    ["a 65-character id", `${ISO}|${"a".repeat(65)}`],
  ])("reads %s as not-a-cursor under both rules", (_label, value) => {
    expect(parseKeysetPosition(value, { timestamp: "iso" }).kind).toBe(
      "not-a-cursor",
    );
    expect(parseKeysetPosition(value, { timestamp: "lenient" }).kind).toBe(
      "not-a-cursor",
    );
  });

  it("distinguishes a well-shaped impossible instant from a wrong shape", () => {
    expect(
      parseKeysetPosition("2026-13-45T99:99:99.000Z|abc", { timestamp: "iso" }),
    ).toEqual({ kind: "invalid" });
    expect(
      parseKeysetPosition("not-a-date|abc", { timestamp: "lenient" }),
    ).toEqual({ kind: "invalid" });
  });

  it("applies a length cap only when given one", () => {
    const long = `${ISO}|${"a".repeat(64)}`;

    expect(long.length).toBeGreaterThan(KEYSET_CURSOR_MAX_ENCODED_LENGTH);
    expect(parseKeysetPosition(long, { timestamp: "iso" }).kind).toBe(
      "position",
    );
    expect(
      parseKeysetPosition(long, {
        timestamp: "iso",
        maxLength: KEYSET_CURSOR_MAX_ENCODED_LENGTH,
      }).kind,
    ).toBe("not-a-cursor");
  });

  it("applies inclusive year bounds only when given them", () => {
    const farFuture = "+010000-01-01T00:00:00.000Z|abc";
    const bounded = {
      timestamp: "lenient" as const,
      minYear: 0,
      maxYear: 9999,
    };

    expect(parseKeysetPosition(farFuture, { timestamp: "lenient" }).kind).toBe(
      "position",
    );
    expect(parseKeysetPosition(farFuture, bounded).kind).toBe("invalid");
    expect(
      parseKeysetPosition("-000001-12-31T23:59:59.999Z|abc", bounded).kind,
    ).toBe("invalid");
    expect(
      parseKeysetPosition("0000-01-01T00:00:00.000Z|abc", bounded).kind,
    ).toBe("position");
    expect(
      parseKeysetPosition("9999-12-31T23:59:59.999Z|abc", bounded).kind,
    ).toBe("position");
  });
});

describe("compareKeysetPositions", () => {
  const at = (iso: string, id: string) => ({ createdAt: new Date(iso), id });

  it("orders by timestamp first, then id, and is zero for the same position", () => {
    const older = at("2024-01-01T00:00:00.000Z", "z");
    const newer = at("2024-01-01T00:00:01.000Z", "a");
    const tieA = at("2024-01-01T00:00:00.000Z", "a");

    expect(compareKeysetPositions(older, newer)).toBeLessThan(0);
    expect(compareKeysetPositions(newer, older)).toBeGreaterThan(0);
    expect(compareKeysetPositions(tieA, older)).toBeLessThan(0);
    expect(compareKeysetPositions(older, tieA)).toBeGreaterThan(0);
    expect(compareKeysetPositions(tieA, { ...tieA })).toBe(0);
  });

  it("orders positions exactly as their encoded strings order", () => {
    const positions = [
      at("2024-01-01T00:00:00.000Z", "b"),
      at("2023-12-31T23:59:59.999Z", "z"),
      at("2024-01-01T00:00:00.000Z", "a"),
    ];

    expect(
      [...positions].sort(compareKeysetPositions).map(encodeKeysetPosition),
    ).toEqual(positions.map(encodeKeysetPosition).sort());
  });
});
