import { describe, expect, it } from "vitest";
import {
  matchesRollShape,
  parseRollKindWriteMetadata,
  rollKind,
  rollKindAcceptsWriteShape,
  rollKindSheetClaimsHold,
  rollKindShape,
  rollKindVerifiesSheetClaims,
  validateRollKindDefinition,
} from "./RollKind";

const base = {
  kind: "skillCheck",
  parseMetadata: () => null,
  describe: () => ({ summary: "", tier: null }),
};

describe("validateRollKindDefinition", () => {
  it("accepts a kind with or without a redactor", () => {
    expect(() => validateRollKindDefinition(base)).not.toThrow();
    expect(() =>
      validateRollKindDefinition({ ...base, redactMetadata: () => ({}) }),
    ).not.toThrow();
  });

  it("rejects a redactMetadata that is not a function", () => {
    expect(() =>
      validateRollKindDefinition({ ...base, redactMetadata: "nope" }),
    ).toThrow("redactMetadata");
  });

  it("rejects a validateWriteShape that is not a function", () => {
    expect(() =>
      validateRollKindDefinition({ ...base, validateWriteShape: {} }),
    ).toThrow("validateWriteShape");
  });

  it("rejects a verifySheetClaims that is not a function", () => {
    expect(() =>
      validateRollKindDefinition({ ...base, verifySheetClaims: true }),
    ).toThrow("verifySheetClaims");
  });

  it("rejects a parseWriteMetadata that is not a function", () => {
    expect(() =>
      validateRollKindDefinition({ ...base, parseWriteMetadata: 1 }),
    ).toThrow("parseWriteMetadata");
  });
});

describe("parseRollKindWriteMetadata", () => {
  const readable = (raw: unknown) =>
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>)
      : null;

  it("falls back to parseMetadata when no write parser is declared", () => {
    const kind = rollKind({ ...base, parseMetadata: readable });
    expect(parseRollKindWriteMetadata(kind, { a: 1 })).toEqual({ a: 1 });
    expect(parseRollKindWriteMetadata(kind, "x")).toBeNull();
  });

  it("uses parseWriteMetadata when declared, even where parseMetadata accepts", () => {
    const kind = rollKind({
      ...base,
      parseMetadata: readable,
      parseWriteMetadata: (raw: unknown) => {
        const parsed = readable(raw);
        return parsed && !("outcome" in parsed) ? parsed : null;
      },
    });
    expect(
      parseRollKindWriteMetadata(kind, { outcome: "critical" }),
    ).toBeNull();
    expect(parseRollKindWriteMetadata(kind, { value: 40 })).toEqual({
      value: 40,
    });
  });
});

describe("rollKindShape", () => {
  it("defaults signs to +1 and the modifier to 0, dropping faces", () => {
    expect(
      rollKindShape([
        { sides: 10, count: 2 },
        { sides: 6, count: 1, sign: -1, results: [4] },
      ]),
    ).toEqual({
      groups: [
        { sides: 10, count: 2, sign: 1 },
        { sides: 6, count: 1, sign: -1 },
      ],
      modifier: 0,
    });
    expect(rollKindShape([], 3).modifier).toBe(3);
  });
});

describe("matchesRollShape", () => {
  const d100 = [{ sides: 100, count: 1 }];

  it("accepts exactly the expected groups and modifier", () => {
    expect(matchesRollShape({ groups: d100 }, d100)).toBe(true);
    expect(
      matchesRollShape(
        { groups: [{ sides: 6, count: 1, sign: 1 }], modifier: 1 },
        [{ sides: 6, count: 1 }],
        1,
      ),
    ).toBe(true);
  });

  it("refuses different sides, count, sign, group count or modifier", () => {
    expect(matchesRollShape({ groups: [{ sides: 2, count: 1 }] }, d100)).toBe(
      false,
    );
    expect(matchesRollShape({ groups: [{ sides: 100, count: 2 }] }, d100)).toBe(
      false,
    );
    expect(
      matchesRollShape({ groups: [{ sides: 100, count: 1, sign: -1 }] }, d100),
    ).toBe(false);
    expect(
      matchesRollShape({ groups: [...d100, { sides: 10, count: 1 }] }, d100),
    ).toBe(false);
    expect(matchesRollShape({ groups: d100, modifier: 5 }, d100)).toBe(false);
  });

  it("refuses a persisted group whose faces don't number its count", () => {
    expect(
      matchesRollShape(
        { groups: [{ sides: 100, count: 1, sign: 1, results: [] }] },
        d100,
      ),
    ).toBe(false);
    expect(
      matchesRollShape(
        { groups: [{ sides: 100, count: 1, sign: 1, results: [40] }] },
        d100,
      ),
    ).toBe(true);
  });
});

describe("rollKindAcceptsWriteShape", () => {
  const shape = rollKindShape([{ sides: 2, count: 1 }]);

  it("accepts any dice when the kind declares no check", () => {
    expect(rollKindAcceptsWriteShape(rollKind(base), {}, shape)).toBe(true);
  });

  it("defers to validateWriteShape, handing it the parsed payload", () => {
    const seen: unknown[] = [];
    const kind = rollKind({
      ...base,
      validateWriteShape: (metadata: Record<string, unknown>, s) => {
        seen.push(metadata);
        return matchesRollShape(s, [{ sides: 100, count: 1 }]);
      },
    });
    expect(rollKindAcceptsWriteShape(kind, { a: 1 }, shape)).toBe(false);
    expect(
      rollKindAcceptsWriteShape(
        kind,
        { a: 2 },
        rollKindShape([{ sides: 100, count: 1 }]),
      ),
    ).toBe(true);
    expect(seen).toEqual([{ a: 1 }, { a: 2 }]);
  });
});

describe("rollKindSheetClaimsHold", () => {
  it("holds for any sheet when the kind declares no check", () => {
    const kind = rollKind(base);
    expect(rollKindVerifiesSheetClaims(kind)).toBe(false);
    expect(rollKindSheetClaimsHold(kind, { value: 99 }, {})).toBe(true);
  });

  it("defers to verifySheetClaims with the payload and the sheet", () => {
    const kind = rollKind({
      ...base,
      verifySheetClaims: (
        metadata: Record<string, unknown>,
        sheet: Readonly<Record<string, unknown>>,
      ) => metadata.value === sheet.skill,
    });
    expect(rollKindVerifiesSheetClaims(kind)).toBe(true);
    expect(rollKindSheetClaimsHold(kind, { value: 40 }, { skill: 40 })).toBe(
      true,
    );
    expect(rollKindSheetClaimsHold(kind, { value: 99 }, { skill: 40 })).toBe(
      false,
    );
  });
});
