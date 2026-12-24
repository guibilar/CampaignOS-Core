import { describe, expect, it, vi } from "vitest";
import { DiceRoll } from "./DiceRoll";
import { DiceRollId } from "./DiceRollId";
import { DiceRollVisibility } from "./DiceRollVisibility";

const validProps = {
  campaignId: "campaign-1",
  sessionId: "session-1",
  rollerUserId: "user-1",
  groups: [{ sides: 10, count: 3 }],
};

const fixedRng = (...values: number[]) => {
  let index = 0;
  return () => values[index++];
};

describe("DiceRoll", () => {
  it("rolls dice with the injected rng and computes the total", () => {
    const diceRoll = DiceRoll.roll({
      ...validProps,
      modifier: 2,
      rng: fixedRng(0, 0.5, 0.99),
    });

    expect(diceRoll.Groups).toEqual([
      { sides: 10, count: 3, sign: 1, results: [1, 6, 10] },
    ]);
    expect(diceRoll.Modifier).toBe(2);
    expect(diceRoll.Total).toBe(19);
  });

  it("defaults modifier to 0, entityId/label to null, and visibility to PUBLIC", () => {
    const diceRoll = DiceRoll.roll(validProps);

    expect(diceRoll.Modifier).toBe(0);
    expect(diceRoll.EntityId).toBeNull();
    expect(diceRoll.Label).toBeNull();
    expect(diceRoll.Visibility).toBe(DiceRollVisibility.PUBLIC);
  });

  describe("modifier bounds", () => {
    // `total` is a non-null GraphQL Int (32-bit). An unbounded modifier let a
    // roll persist whose total could not be serialized, which then made every
    // page of roll history containing it fail.
    it.each([2_147_483_647, -2_147_483_648, 1_000_001, 1.5, NaN])(
      "rejects modifier %s",
      (modifier) => {
        expect(() => DiceRoll.roll({ ...validProps, modifier })).toThrow(
          "Dice roll modifier must be an integer between",
        );
      },
    );

    it("accepts the largest allowed modifier and keeps the total in Int range", () => {
      const diceRoll = DiceRoll.roll({ ...validProps, modifier: 1_000_000 });

      expect(Math.abs(diceRoll.Total)).toBeLessThan(2 ** 31);
    });
  });

  describe("roll kind", () => {
    it("defaults kind and metadata to null for an ad hoc roll", () => {
      const diceRoll = DiceRoll.roll(validProps);

      expect(diceRoll.Kind).toBeNull();
      expect(diceRoll.MetadataJson).toBeNull();
    });

    it("keeps a qualified kind and its opaque payload verbatim", () => {
      const diceRoll = DiceRoll.roll({
        ...validProps,
        kind: "lanternfall:skillCheck",
        metadataJson: JSON.stringify({ skillName: "Keen Eyes" }),
      });

      expect(diceRoll.Kind).toBe("lanternfall:skillCheck");
      expect(diceRoll.MetadataJson).toBe('{"skillName":"Keen Eyes"}');
    });

    it.each([
      ["unqualified", "skillCheck"],
      ["an empty plugin id", ":skillCheck"],
      ["an empty kind", "lanternfall:"],
      ["an upper-case plugin id", "CallOfLanternfall:skillCheck"],
      ["more than one separator", "lantern:skill:check"],
    ])("rejects a kind that is %s", (_case, kind) => {
      expect(() => DiceRoll.roll({ ...validProps, kind })).toThrow(
        "Dice roll kind must be",
      );
    });

    // Metadata is a roll kind's payload; with no kind, nothing knows how to
    // read it back, so storing it would be write-only.
    it("rejects metadata with no kind to interpret it", () => {
      expect(() =>
        DiceRoll.roll({ ...validProps, metadataJson: '{"a":1}' }),
      ).toThrow("Dice roll metadata requires a roll kind");
    });

    it("rejects metadata that isn't valid JSON", () => {
      expect(() =>
        DiceRoll.roll({
          ...validProps,
          kind: "lanternfall:skillCheck",
          metadataJson: "{not json",
        }),
      ).toThrow("Dice roll metadata must be valid JSON.");
    });

    it.each([
      ["an array", "[1,2]"],
      ["a bare string", '"hello"'],
      ["null", "null"],
    ])("rejects metadata that is %s rather than an object", (_case, json) => {
      expect(() =>
        DiceRoll.roll({
          ...validProps,
          kind: "lanternfall:skillCheck",
          metadataJson: json,
        }),
      ).toThrow("Dice roll metadata must be a JSON object.");
    });

    it("rejects metadata past the length cap", () => {
      expect(() =>
        DiceRoll.roll({
          ...validProps,
          kind: "lanternfall:skillCheck",
          metadataJson: JSON.stringify({ note: "x".repeat(4001) }),
        }),
      ).toThrow("Dice roll metadata cannot exceed");
    });

    // The mapper always supplies both, but a row written before these
    // columns existed reads back as undefined.
    it("rehydrates a roll that predates the columns as kindless", () => {
      const diceRoll = DiceRoll.rehydrate({
        id: DiceRollId.create(),
        campaignId: "campaign-1",
        sessionId: null,
        rollerUserId: "user-1",
        entityId: null,
        label: "Handful of dice",
        kind: undefined as unknown as null,
        metadataJson: undefined as unknown as null,
        groups: [{ sides: 6, count: 1, sign: 1, results: [4] }],
        modifier: 0,
        visibility: DiceRollVisibility.PUBLIC,
        createdAt: new Date(),
      });

      expect(diceRoll.Kind).toBeNull();
      expect(diceRoll.MetadataJson).toBeNull();
    });
  });

  it("rolls a signed multi-group expression, e.g. 3d10+1-2+7-2d6", () => {
    const diceRoll = DiceRoll.roll({
      campaignId: "campaign-1",
      sessionId: "session-1",
      rollerUserId: "user-1",
      groups: [
        { sides: 10, count: 3, sign: 1 },
        { sides: 6, count: 2, sign: -1 },
      ],
      modifier: 6, // +1-2+7
      rng: fixedRng(0, 0.5, 0.99, 0, 0.99),
    });

    expect(diceRoll.Groups).toEqual([
      { sides: 10, count: 3, sign: 1, results: [1, 6, 10] },
      { sides: 6, count: 2, sign: -1, results: [1, 6] },
    ]);
    // (1+6+10) - (1+6) + 6 = 17 - 7 + 6 = 16
    expect(diceRoll.Total).toBe(16);
  });

  it("rejects a dice count outside [1, 100]", () => {
    expect(() =>
      DiceRoll.roll({
        ...validProps,
        groups: [{ sides: 10, count: 0 }],
      }),
    ).toThrow("Dice count must be an integer between 1 and 100.");
    expect(() =>
      DiceRoll.roll({
        ...validProps,
        groups: [{ sides: 10, count: 101 }],
      }),
    ).toThrow("Dice count must be an integer between 1 and 100.");
  });

  it("rejects dice sides outside [2, 1000]", () => {
    expect(() =>
      DiceRoll.roll({
        ...validProps,
        groups: [{ sides: 1, count: 3 }],
      }),
    ).toThrow("Dice sides must be an integer between 2 and 1000.");
    expect(() =>
      DiceRoll.roll({
        ...validProps,
        groups: [{ sides: 1001, count: 3 }],
      }),
    ).toThrow("Dice sides must be an integer between 2 and 1000.");
  });

  it("refuses an oversized count before drawing a single die", () => {
    const rng = vi.fn(() => 0.5);
    expect(() =>
      DiceRoll.roll({
        ...validProps,
        groups: [{ sides: 6, count: 2147483647 }],
        rng,
      }),
    ).toThrow("Dice count must be an integer between 1 and 100.");
    expect(rng).not.toHaveBeenCalled();
  });

  it("rejects a total dice count across groups above 100", () => {
    expect(() =>
      DiceRoll.roll({
        ...validProps,
        groups: [
          { sides: 10, count: 60 },
          { sides: 6, count: 60, sign: -1 },
        ],
      }),
    ).toThrow("Total dice rolled across all groups cannot exceed 100.");
  });

  it("rejects more than 10 groups", () => {
    const groups = Array.from({ length: 11 }, () => ({ sides: 6, count: 1 }));
    expect(() => DiceRoll.roll({ ...validProps, groups })).toThrow(
      "A roll must have between 1 and 10 dice groups.",
    );
  });

  it("rejects an empty groups list", () => {
    expect(() => DiceRoll.roll({ ...validProps, groups: [] })).toThrow(
      "A roll must have between 1 and 10 dice groups.",
    );
  });

  it("rejects a label longer than 200 characters", () => {
    expect(() =>
      DiceRoll.roll({ ...validProps, label: "a".repeat(201) }),
    ).toThrow("Dice roll label cannot exceed 200 characters.");
  });

  it.each(["campaignId", "sessionId", "rollerUserId"] as const)(
    "rejects an empty %s",
    (field) => {
      expect(() => DiceRoll.roll({ ...validProps, [field]: "  " })).toThrow(
        "is required.",
      );
    },
  );

  it("allows a null sessionId for a roll made outside any session", () => {
    const diceRoll = DiceRoll.roll({ ...validProps, sessionId: null });

    expect(diceRoll.SessionId).toBeNull();
  });

  it("allows an omitted sessionId, defaulting it to null", () => {
    const diceRoll = DiceRoll.roll({
      campaignId: validProps.campaignId,
      rollerUserId: validProps.rollerUserId,
      groups: validProps.groups,
    });

    expect(diceRoll.SessionId).toBeNull();
  });

  it("rehydrates preserving id, groups, and total derived from them", () => {
    const id = DiceRollId.create();
    const createdAt = new Date("2024-01-01T00:00:00Z");

    const diceRoll = DiceRoll.rehydrate({
      id,
      campaignId: "campaign-1",
      sessionId: "session-1",
      rollerUserId: "user-1",
      entityId: "entity-1",
      label: "Perception + Awareness",
      groups: [{ sides: 10, count: 2, sign: 1, results: [4, 9] }],
      modifier: 1,
      visibility: DiceRollVisibility.PUBLIC,
      createdAt,
    });

    expect(diceRoll.Id.equals(id)).toBe(true);
    expect(diceRoll.EntityId).toBe("entity-1");
    expect(diceRoll.Label).toBe("Perception + Awareness");
    expect(diceRoll.Groups).toEqual([
      { sides: 10, count: 2, sign: 1, results: [4, 9] },
    ]);
    expect(diceRoll.Total).toBe(14);
    expect(diceRoll.CreatedAt).toBe(createdAt);
  });

  it("rehydrates a session-less roll", () => {
    const diceRoll = DiceRoll.rehydrate({
      id: DiceRollId.create(),
      campaignId: "campaign-1",
      sessionId: null,
      rollerUserId: "user-1",
      entityId: null,
      label: null,
      groups: [{ sides: 10, count: 1, sign: 1, results: [5] }],
      modifier: 0,
      visibility: DiceRollVisibility.PUBLIC,
      createdAt: new Date(),
    });

    expect(diceRoll.SessionId).toBeNull();
  });

  it("rejects a results array whose length doesn't match its group's count", () => {
    expect(() =>
      DiceRoll.rehydrate({
        id: DiceRollId.create(),
        campaignId: "campaign-1",
        sessionId: "session-1",
        rollerUserId: "user-1",
        entityId: null,
        label: null,
        groups: [{ sides: 10, count: 3, sign: 1, results: [1, 2] }],
        modifier: 0,
        visibility: DiceRollVisibility.PUBLIC,
        createdAt: new Date(),
      }),
    ).toThrow("Dice roll results must have exactly one entry per rolled die.");
  });
});
