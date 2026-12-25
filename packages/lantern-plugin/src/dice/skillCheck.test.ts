import { describe, expect, it } from "vitest";
import {
  skillCheckRoll,
  skillCheckRollKind,
  type SkillCheckMetadata,
} from "./skillCheck";

const metadata: SkillCheckMetadata = {
  attribute: "wits",
  rating: 3,
  difficulty: 12,
  spentLight: false,
};

function tierOf(
  results: [number, number],
  change: Partial<SkillCheckMetadata> = {},
) {
  const claim = { ...metadata, ...change };
  const modifier = skillCheckRoll(claim).modifier!;
  return skillCheckRollKind.describe({
    label: null,
    groups: [{ sides: 10, count: 2, sign: 1, results }],
    modifier,
    total: results[0] + results[1] + modifier,
    metadata: claim,
  }).tier;
}

describe("skill check", () => {
  it("succeeds exactly at the difficulty", () => {
    expect(tierOf([4, 5])).toBe("success");
    expect(tierOf([4, 4])).toBe("failure");
  });

  it("reads doubles at the ends whatever the total", () => {
    expect(tierOf([10, 10], { rating: 0 })).toBe("critical");
    expect(tierOf([1, 1], { rating: 10, difficulty: 9 })).toBe("fumble");
  });

  it("adds the Light bonus", () => {
    expect(tierOf([3, 3], { spentLight: true })).toBe("success");
  });

  it("refuses metadata that it did not write", () => {
    expect(skillCheckRollKind.parseMetadata(metadata)).toEqual(metadata);
    expect(skillCheckRollKind.parseMetadata(null)).toBeNull();
    expect(
      skillCheckRollKind.parseMetadata({
        ...metadata,
        attribute: "constructor",
      }),
    ).toBeNull();
    expect(
      skillCheckRollKind.parseMetadata({ ...metadata, difficulty: 2 }),
    ).toBeNull();
  });

  it("refuses other dice, another modifier, and a rating the sheet does not have", () => {
    const shape = {
      groups: [{ sides: 10, count: 2, sign: 1 as const }],
      modifier: 3,
    };
    const { validateWriteShape, verifySheetClaims } = skillCheckRollKind;
    expect(validateWriteShape!(metadata, shape)).toBe(true);
    expect(validateWriteShape!(metadata, { ...shape, modifier: 9 })).toBe(
      false,
    );
    expect(
      validateWriteShape!(metadata, {
        ...shape,
        groups: [{ sides: 20, count: 2, sign: 1 }],
      }),
    ).toBe(false);
    expect(verifySheetClaims!(metadata, { wits: 3 })).toBe(true);
    expect(verifySheetClaims!(metadata, { wits: 2 })).toBe(false);
  });
});

describe("what a skill check says about the sheet", () => {
  const {
    parseMetadata,
    parseWriteMetadata,
    redactMetadata,
    describe: read,
  } = skillCheckRollKind;
  const roll = {
    label: null,
    groups: [{ sides: 10, count: 2, sign: 1 as const, results: [4, 5] }],
    modifier: 3,
    total: 12,
  };

  it("hides the rating and keeps the outcome", () => {
    const redacted = redactMetadata!({ ...roll, metadata });
    expect(redacted).toEqual({ ...metadata, rating: null });
    expect(parseMetadata(redacted)).toEqual(redacted);
    expect(read({ ...roll, metadata: redacted as SkillCheckMetadata })).toEqual(
      read({ ...roll, metadata }),
    );
  });

  it("refuses to record a redacted roll", () => {
    expect(parseWriteMetadata!(metadata)).toEqual(metadata);
    expect(parseWriteMetadata!({ ...metadata, rating: null })).toBeNull();
  });

  it("refuses the Light bonus from a sheet with no Light", () => {
    const { verifySheetClaims } = skillCheckRollKind;
    const boosted = { ...metadata, spentLight: true };
    expect(verifySheetClaims!(boosted, { wits: 3, light: 1 })).toBe(true);
    expect(verifySheetClaims!(boosted, { wits: 3, light: 0 })).toBe(false);
    expect(verifySheetClaims!(boosted, { wits: 3 })).toBe(false);
  });

  it("rolls a fractional attribute at its whole part", () => {
    expect(skillCheckRollKind.verifySheetClaims!(metadata, { wits: 3.5 })).toBe(
      true,
    );
  });
});
