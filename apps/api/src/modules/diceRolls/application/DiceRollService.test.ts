import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  Campaign,
  CampaignMember,
  CampaignMemberRepository,
  CampaignRepository,
  DiceRoll,
  DiceRollRepository,
  Entity,
  EntityCategory,
  EntityRepository,
  EntityVisibility,
  Session,
  SessionRepository,
  UserId,
  ValidationError,
} from "@campaignos/domain";
import { DiceRollService } from "./DiceRollService";

function makeDiceRollRepository(): DiceRollRepository {
  return {
    findById: vi.fn(),
    findByCampaignPage: vi.fn(),
    findLinkedEntityAccess: vi.fn(),
    create: vi.fn(),
  };
}

function makeSessionRepository(): SessionRepository {
  return {
    findById: vi.fn(),
    findByCampaign: vi.fn(),
    findMaxSessionNumber: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    attachAttendee: vi.fn(),
    detachAttendee: vi.fn(),
    listAttendeeUserIds: vi.fn(),
  };
}

function makeEntityRepository(): EntityRepository {
  return {
    findById: vi.fn(),
    findByCampaign: vi.fn(),
    existsByName: vi.fn(),
    findByName: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  };
}

function makeCampaignRepository(): CampaignRepository {
  return {
    findById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    archive: vi.fn(),
    listCampaigns: vi.fn(),
    listScenarios: vi.fn(),
  };
}

function makeCampaignMemberRepository(): CampaignMemberRepository {
  return {
    listByCampaign: vi.fn(),
    findByCampaignAndUser: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    transferOwnership: vi.fn(),
  };
}

const session = Session.create({
  campaignId: "campaign-1",
  sessionNumber: 1,
  date: new Date("2024-01-01T00:00:00Z"),
});

function makeMember(userId: string, role: CampaignMember["Role"]) {
  return CampaignMember.create({
    campaignId: "campaign-1",
    userId: UserId.fromString(userId),
    role,
  });
}

function makeCharacter(ownerUserId: string | null) {
  return Entity.create({
    campaignId: "campaign-1",
    type: "Ranger",
    category: EntityCategory.CHARACTER,
    name: "Nadea",
    visibility: EntityVisibility.PUBLIC,
    isPlayerCharacter: ownerUserId !== null,
    ownerUserId,
  });
}

// Stands in for the real plugin registry: the service only asks it which
// roll kinds exist, and pinning that here keeps these tests independent of
// what the bundled Lanternfall plugin happens to declare.
const pluginRegistry = {
  list: () => [
    {
      manifest: {
        id: "lanternfall",
        name: "Lanternfall",
        version: "1.0.0",
        description: "test",
      },
      rollKinds: [
        {
          kind: "skillCheck",
          parseMetadata: (raw: unknown) => raw as Record<string, unknown>,
          describe: () => ({ summary: "Skill check", tier: null }),
          redactMetadata: ({
            metadata,
            total,
          }: {
            metadata: Record<string, unknown>;
            total: number;
          }) => {
            const rest = { ...metadata };
            delete rest.value;
            return { ...rest, redacted: true, total };
          },
        },
        {
          kind: "damage",
          parseMetadata: (raw: unknown) => raw as Record<string, unknown>,
          describe: () => ({ summary: "Damage", tier: null }),
        },
        // Reads a recorded outcome back (the redacted shape), but refuses it
        // on write.
        {
          kind: "check",
          parseMetadata: (raw: unknown) => raw as Record<string, unknown>,
          parseWriteMetadata: (raw: unknown) =>
            typeof (raw as Record<string, unknown>).value === "number" &&
            !("outcome" in (raw as Record<string, unknown>))
              ? (raw as Record<string, unknown>)
              : null,
          describe: () => ({ summary: "Check", tier: null }),
        },
        // No write parser: parseMetadata is the write-time check.
        {
          kind: "loss",
          parseMetadata: (raw: unknown) =>
            typeof (raw as Record<string, unknown>).notation === "string"
              ? (raw as Record<string, unknown>)
              : null,
          describe: () => ({ summary: "Loss", tier: null }),
        },
        // Reads its outcome off a single d100 with no modifier, and says so.
        {
          kind: "percentile",
          parseMetadata: (raw: unknown) => raw as Record<string, unknown>,
          validateWriteShape: (
            metadata: Record<string, unknown>,
            shape: {
              groups: { sides: number; count: number; sign: number }[];
              modifier: number;
            },
          ) =>
            metadata.value !== undefined &&
            shape.modifier === 0 &&
            shape.groups.length === 1 &&
            shape.groups[0]!.sides === 100 &&
            shape.groups[0]!.count === 1 &&
            shape.groups[0]!.sign === 1,
          describe: () => ({ summary: "Percentile", tier: null }),
        },
        // Claims a sheet value: `value` must be the sheet's `skill`.
        {
          kind: "claimed",
          parseMetadata: (raw: unknown) => raw as Record<string, unknown>,
          verifySheetClaims: (
            metadata: Record<string, unknown>,
            sheet: Record<string, unknown>,
          ) => metadata.value === sheet.skill,
          describe: () => ({ summary: "Claimed", tier: null }),
        },
      ],
    },
  ],
} as unknown as ConstructorParameters<typeof DiceRollService>[4];

describe("DiceRollService", () => {
  let diceRollRepository: DiceRollRepository;
  let sessionRepository: SessionRepository;
  let entityRepository: EntityRepository;
  let campaignMemberRepository: CampaignMemberRepository;
  let campaignRepository: CampaignRepository;
  let service: DiceRollService;

  beforeEach(() => {
    diceRollRepository = makeDiceRollRepository();
    sessionRepository = makeSessionRepository();
    entityRepository = makeEntityRepository();
    campaignMemberRepository = makeCampaignMemberRepository();
    campaignRepository = makeCampaignRepository();
    service = new DiceRollService(
      diceRollRepository,
      sessionRepository,
      entityRepository,
      campaignMemberRepository,
      pluginRegistry,
      campaignRepository,
    );

    vi.mocked(sessionRepository.findById).mockResolvedValue(session);
    // The default table declares the system the fake registry's one plugin
    // owns, so every test that isn't about the system gate keeps passing a
    // kind through. The gating tests below override this per-case.
    vi.mocked(campaignRepository.findById).mockResolvedValue(
      Campaign.create({ name: "Table", systemId: "lanternfall" }),
    );
  });

  it("rolls dice for a member with no entity, using a deterministic rng via the domain layer's own tests", async () => {
    vi.mocked(campaignMemberRepository.findByCampaignAndUser).mockResolvedValue(
      makeMember("user-1", "PLAYER"),
    );

    const diceRoll = await service.rollDice({
      sessionId: session.Id.toString(),
      campaignId: "campaign-1",
      rollerUserId: "user-1",
      groups: [{ sides: 10, count: 6 }],
    });

    expect(diceRoll.CampaignId).toBe("campaign-1");
    expect(diceRoll.SessionId).toBe(session.Id.toString());
    expect(diceRoll.Groups[0].results).toHaveLength(6);
    expect(diceRollRepository.create).toHaveBeenCalledWith(diceRoll);
  });

  it("draws from an injected dice script (the e2e seam), and rolls for real once it is empty", async () => {
    vi.mocked(campaignMemberRepository.findByCampaignAndUser).mockResolvedValue(
      makeMember("user-1", "PLAYER"),
    );
    const queue: number[][] = [[42]];
    const scripted = new DiceRollService(
      diceRollRepository,
      sessionRepository,
      entityRepository,
      campaignMemberRepository,
      pluginRegistry,
      campaignRepository,
      { next: () => queue.shift() ?? null },
    );
    const dto = {
      campaignId: "campaign-1",
      rollerUserId: "user-1",
      groups: [{ sides: 100, count: 1 }],
    };

    expect((await scripted.rollDice(dto)).Groups[0].results).toEqual([42]);
    const unscripted = (await scripted.rollDice(dto)).Groups[0].results[0];
    expect(unscripted).toBeGreaterThanOrEqual(1);
    expect(unscripted).toBeLessThanOrEqual(100);
  });

  it("refuses a session that belongs to a different campaign than the one authorized", async () => {
    vi.mocked(campaignMemberRepository.findByCampaignAndUser).mockResolvedValue(
      makeMember("user-1", "PLAYER"),
    );

    await expect(
      service.rollDice({
        sessionId: session.Id.toString(),
        campaignId: "campaign-2",
        rollerUserId: "user-1",
        groups: [{ sides: 6, count: 1 }],
      }),
    ).rejects.toThrow("Session not found.");
    expect(diceRollRepository.create).not.toHaveBeenCalled();
  });

  it("carries a roll kind and its opaque payload through to the aggregate", async () => {
    vi.mocked(campaignMemberRepository.findByCampaignAndUser).mockResolvedValue(
      makeMember("user-1", "PLAYER"),
    );

    const diceRoll = await service.rollDice({
      sessionId: session.Id.toString(),
      campaignId: "campaign-1",
      rollerUserId: "user-1",
      kind: "lanternfall:skillCheck",
      metadataJson: '{"skillName":"Keen Eyes","skillValue":65}',
      groups: [{ sides: 100, count: 1 }],
    });

    expect(diceRoll.Kind).toBe("lanternfall:skillCheck");
    // Stored verbatim — this layer never parses or rewrites a kind's payload.
    expect(diceRoll.MetadataJson).toBe(
      '{"skillName":"Keen Eyes","skillValue":65}',
    );
  });

  it("rejects a roll naming a kind no registered plugin declares", async () => {
    vi.mocked(campaignMemberRepository.findByCampaignAndUser).mockResolvedValue(
      makeMember("user-1", "PLAYER"),
    );

    // Persisting it would make a row every surface has to fall through on —
    // there is nothing that knows how to read its metadata back.
    await expect(
      service.rollDice({
        sessionId: session.Id.toString(),
        campaignId: "campaign-1",
        rollerUserId: "user-1",
        kind: "lanternfall:noSuchKind",
        groups: [{ sides: 100, count: 1 }],
      }),
    ).rejects.toThrow("Unknown dice roll kind");
  });

  describe("write-time metadata validation", () => {
    beforeEach(() => {
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(makeMember("user-1", "PLAYER"));
    });

    const rollWith = (kind: string, metadataJson: string | null) =>
      service.rollDice({
        campaignId: "campaign-1",
        rollerUserId: "user-1",
        kind,
        metadataJson,
        groups: [{ sides: 100, count: 1 }],
      });

    // A redacted payload records its outcome in place of the value, and the
    // kind describes that outcome without consulting the dice — so writing
    // one would let a Player make a 97 read as a Critical for everyone.
    it("refuses a payload the kind's parseWriteMetadata rejects, even one parseMetadata reads", async () => {
      await expect(
        rollWith("lanternfall:check", '{"value":null,"outcome":"critical"}'),
      ).rejects.toThrow("isn't a valid 'lanternfall:check' payload");
      await expect(
        rollWith("lanternfall:check", '{"value":40,"outcome":"critical"}'),
      ).rejects.toThrow(ValidationError);
      expect(diceRollRepository.create).not.toHaveBeenCalled();
    });

    it("accepts what parseWriteMetadata accepts", async () => {
      const roll = await rollWith("lanternfall:check", '{"value":40}');
      expect(roll.MetadataJson).toBe('{"value":40}');
      expect(diceRollRepository.create).toHaveBeenCalledWith(roll);
    });

    it("falls back to parseMetadata for a kind with no write parser", async () => {
      await expect(
        rollWith("lanternfall:loss", '{"notation":7}'),
      ).rejects.toThrow(ValidationError);
      await expect(
        rollWith("lanternfall:loss", '{"notation":"1D6"}'),
      ).resolves.toBeInstanceOf(DiceRoll);
    });

    it("still allows a kinded roll with no metadata, and rejects malformed JSON", async () => {
      await expect(rollWith("lanternfall:check", null)).resolves.toBeInstanceOf(
        DiceRoll,
      );
      await expect(rollWith("lanternfall:check", "{nope")).rejects.toThrow(
        "Dice roll metadata must be valid JSON.",
      );
    });

    // The payload is honest, the dice are not: a single d2 checked as a
    // percentile reads as a Critical for every viewer.
    it("refuses dice of a shape the kind's validateWriteShape rejects", async () => {
      const shaped = (
        groups: { sides: number; count: number; sign?: 1 | -1 }[],
        modifier?: number,
      ) =>
        service.rollDice({
          campaignId: "campaign-1",
          rollerUserId: "user-1",
          kind: "lanternfall:percentile",
          metadataJson: '{"value":40}',
          groups,
          modifier,
        });
      await expect(shaped([{ sides: 2, count: 1 }])).rejects.toThrow(
        "These dice aren't the roll a 'lanternfall:percentile' payload describes.",
      );
      await expect(shaped([{ sides: 100, count: 1 }], -50)).rejects.toThrow(
        ValidationError,
      );
      await expect(
        shaped([{ sides: 100, count: 1, sign: -1 }]),
      ).rejects.toThrow(ValidationError);
      expect(diceRollRepository.create).not.toHaveBeenCalled();
      await expect(shaped([{ sides: 100, count: 1 }])).resolves.toBeInstanceOf(
        DiceRoll,
      );
    });

    it("hands validateWriteShape the parsed payload, and skips it with no metadata", async () => {
      await expect(
        service.rollDice({
          campaignId: "campaign-1",
          rollerUserId: "user-1",
          kind: "lanternfall:percentile",
          metadataJson: "{}",
          groups: [{ sides: 100, count: 1 }],
        }),
      ).rejects.toThrow(ValidationError);
      await expect(
        service.rollDice({
          campaignId: "campaign-1",
          rollerUserId: "user-1",
          kind: "lanternfall:percentile",
          metadataJson: null,
          groups: [{ sides: 2, count: 1 }],
        }),
      ).resolves.toBeInstanceOf(DiceRoll);
    });

    it("accepts any dice for a kind that declares no shape check", async () => {
      await expect(
        service.rollDice({
          campaignId: "campaign-1",
          rollerUserId: "user-1",
          kind: "lanternfall:damage",
          metadataJson: "{}",
          groups: [{ sides: 6, count: 3 }],
          modifier: 2,
        }),
      ).resolves.toBeInstanceOf(DiceRoll);
    });
  });

  describe("sheet claims", () => {
    function characterWithSkill(ownerUserId: string, skill: number) {
      return Entity.create({
        campaignId: "campaign-1",
        type: "Ranger",
        category: EntityCategory.CHARACTER,
        name: "Nadea",
        visibility: EntityVisibility.PUBLIC,
        isPlayerCharacter: true,
        ownerUserId,
        extensionValues: { skill },
      });
    }

    function claim(value: number, entityId: string | null) {
      return service.rollDice({
        campaignId: "campaign-1",
        rollerUserId: "user-1",
        entityId,
        kind: "lanternfall:claimed",
        metadataJson: JSON.stringify({ value }),
        groups: [{ sides: 100, count: 1 }],
      });
    }

    it("refuses a Player's claim the sheet of their character doesn't hold", async () => {
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(makeMember("user-1", "PLAYER"));
      const pc = characterWithSkill("user-1", 40);
      vi.mocked(entityRepository.findById).mockResolvedValue(pc);

      await expect(claim(99, pc.Id.toString())).rejects.toThrow(
        "This roll doesn't match your character's saved sheet.",
      );
      expect(diceRollRepository.create).not.toHaveBeenCalled();
      await expect(claim(40, pc.Id.toString())).resolves.toBeInstanceOf(
        DiceRoll,
      );
    });

    it("refuses a Player's claim with no character to check it against", async () => {
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(makeMember("user-1", "PLAYER"));

      await expect(claim(40, null)).rejects.toThrow(
        "This roll must be made for a character you own.",
      );
    });

    it("trusts a writer's claim", async () => {
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(makeMember("user-1", "STORYTELLER"));
      const npc = characterWithSkill("user-2", 40);
      vi.mocked(entityRepository.findById).mockResolvedValue(npc);

      await expect(claim(99, npc.Id.toString())).resolves.toBeInstanceOf(
        DiceRoll,
      );
      await expect(claim(99, null)).resolves.toBeInstanceOf(DiceRoll);
    });

    it("leaves a kind without a claim check, and a payload-free roll, alone", async () => {
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(makeMember("user-1", "PLAYER"));

      await expect(
        service.rollDice({
          campaignId: "campaign-1",
          rollerUserId: "user-1",
          kind: "lanternfall:damage",
          metadataJson: '{"value":99}',
          groups: [{ sides: 6, count: 1 }],
        }),
      ).resolves.toBeInstanceOf(DiceRoll);
      await expect(
        service.rollDice({
          campaignId: "campaign-1",
          rollerUserId: "user-1",
          kind: "lanternfall:claimed",
          metadataJson: null,
          groups: [{ sides: 100, count: 1 }],
        }),
      ).resolves.toBeInstanceOf(DiceRoll);
    });
  });

  describe("campaign system gating", () => {
    // The same gate EntityService applies to a plugin-owned entity type and
    // pluginState applies to a state slot. `kind` arrives from the client, so
    // "some plugin declares it" was never the question worth asking.
    beforeEach(() => {
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(makeMember("user-1", "PLAYER"));
    });

    it("rejects a kind belonging to a system the campaign hasn't declared", async () => {
      vi.mocked(campaignRepository.findById).mockResolvedValue(
        Campaign.create({ name: "Table", systemId: "other-plugin" }),
      );

      await expect(
        service.rollDice({
          sessionId: session.Id.toString(),
          campaignId: "campaign-1",
          rollerUserId: "user-1",
          kind: "lanternfall:skillCheck",
          groups: [{ sides: 100, count: 1 }],
        }),
      ).rejects.toThrow("belongs to a different campaign system");
      expect(diceRollRepository.create).not.toHaveBeenCalled();
    });

    it("rejects any kinded roll in a campaign with no declared system", async () => {
      vi.mocked(campaignRepository.findById).mockResolvedValue(
        Campaign.create({ name: "Table", systemId: null }),
      );

      await expect(
        service.rollDice({
          sessionId: session.Id.toString(),
          campaignId: "campaign-1",
          rollerUserId: "user-1",
          kind: "lanternfall:skillCheck",
          groups: [{ sides: 100, count: 1 }],
        }),
      ).rejects.toThrow("belongs to a different campaign system");
      expect(diceRollRepository.create).not.toHaveBeenCalled();
    });

    it("still allows an ad hoc roll in a campaign with no declared system", async () => {
      // The gate is about a kind naming a plugin, not about plugins being
      // involved at all — a core roll has no kind to check.
      vi.mocked(campaignRepository.findById).mockResolvedValue(
        Campaign.create({ name: "Table", systemId: null }),
      );

      const diceRoll = await service.rollDice({
        sessionId: session.Id.toString(),
        campaignId: "campaign-1",
        rollerUserId: "user-1",
        groups: [{ sides: 20, count: 1 }],
      });

      expect(diceRoll.Kind).toBeNull();
    });
  });

  it("leaves an ad hoc roll kindless", async () => {
    vi.mocked(campaignMemberRepository.findByCampaignAndUser).mockResolvedValue(
      makeMember("user-1", "PLAYER"),
    );

    const diceRoll = await service.rollDice({
      sessionId: session.Id.toString(),
      campaignId: "campaign-1",
      rollerUserId: "user-1",
      label: "Handful of dice",
      groups: [{ sides: 6, count: 3 }],
    });

    expect(diceRoll.Kind).toBeNull();
    expect(diceRoll.MetadataJson).toBeNull();
    expect(diceRoll.Label).toBe("Handful of dice");
  });

  it("rejects a roller who isn't a member of the session's campaign", async () => {
    vi.mocked(campaignMemberRepository.findByCampaignAndUser).mockResolvedValue(
      null,
    );

    await expect(
      service.rollDice({
        sessionId: session.Id.toString(),
        campaignId: "campaign-1",
        rollerUserId: "outsider",
        groups: [{ sides: 10, count: 6 }],
      }),
    ).rejects.toThrow("Roller is not a member of this campaign.");

    expect(diceRollRepository.create).not.toHaveBeenCalled();
  });

  it("throws when the session doesn't exist", async () => {
    vi.mocked(sessionRepository.findById).mockResolvedValue(null);

    await expect(
      service.rollDice({
        sessionId: session.Id.toString(),
        campaignId: "campaign-1",
        rollerUserId: "user-1",
        groups: [{ sides: 10, count: 6 }],
      }),
    ).rejects.toThrow("Session not found.");
  });

  it("lets a PLAYER roll for a CHARACTER they own", async () => {
    vi.mocked(campaignMemberRepository.findByCampaignAndUser).mockResolvedValue(
      makeMember("user-1", "PLAYER"),
    );
    const character = makeCharacter("user-1");
    vi.mocked(entityRepository.findById).mockResolvedValue(character);

    const diceRoll = await service.rollDice({
      sessionId: session.Id.toString(),
      campaignId: "campaign-1",
      rollerUserId: "user-1",
      entityId: character.Id.toString(),
      groups: [{ sides: 10, count: 2 }],
    });

    expect(diceRoll.EntityId).toBe(character.Id.toString());
  });

  it("rejects a PLAYER rolling for a CHARACTER they don't own", async () => {
    vi.mocked(campaignMemberRepository.findByCampaignAndUser).mockResolvedValue(
      makeMember("user-1", "PLAYER"),
    );
    const character = makeCharacter("someone-else");
    vi.mocked(entityRepository.findById).mockResolvedValue(character);

    await expect(
      service.rollDice({
        sessionId: session.Id.toString(),
        campaignId: "campaign-1",
        rollerUserId: "user-1",
        entityId: character.Id.toString(),
        groups: [{ sides: 10, count: 2 }],
      }),
    ).rejects.toThrow("You can only roll for a character you own.");
  });

  it("lets a STORYTELLER roll for a CHARACTER they don't own (e.g. an NPC)", async () => {
    vi.mocked(campaignMemberRepository.findByCampaignAndUser).mockResolvedValue(
      makeMember("st-1", "STORYTELLER"),
    );
    const character = makeCharacter(null);
    vi.mocked(entityRepository.findById).mockResolvedValue(character);

    const diceRoll = await service.rollDice({
      sessionId: session.Id.toString(),
      campaignId: "campaign-1",
      rollerUserId: "st-1",
      entityId: character.Id.toString(),
      groups: [{ sides: 10, count: 2 }],
    });

    expect(diceRoll.EntityId).toBe(character.Id.toString());
  });

  it("rejects an entity from a different campaign", async () => {
    vi.mocked(campaignMemberRepository.findByCampaignAndUser).mockResolvedValue(
      makeMember("st-1", "STORYTELLER"),
    );
    const otherCampaignEntity = Entity.create({
      campaignId: "campaign-2",
      type: "Ranger",
      category: EntityCategory.CHARACTER,
      name: "Outsider",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityRepository.findById).mockResolvedValue(otherCampaignEntity);

    await expect(
      service.rollDice({
        sessionId: session.Id.toString(),
        campaignId: "campaign-1",
        rollerUserId: "st-1",
        entityId: otherCampaignEntity.Id.toString(),
        groups: [{ sides: 10, count: 2 }],
      }),
    ).rejects.toThrow("Entity does not belong to this campaign.");
  });

  it("rejects a non-CHARACTER entity", async () => {
    vi.mocked(campaignMemberRepository.findByCampaignAndUser).mockResolvedValue(
      makeMember("st-1", "STORYTELLER"),
    );
    const item = Entity.create({
      campaignId: "campaign-1",
      type: "Weapon",
      category: EntityCategory.ITEM,
      name: "A Knife",
      visibility: EntityVisibility.PUBLIC,
    });
    vi.mocked(entityRepository.findById).mockResolvedValue(item);

    await expect(
      service.rollDice({
        sessionId: session.Id.toString(),
        campaignId: "campaign-1",
        rollerUserId: "st-1",
        entityId: item.Id.toString(),
        groups: [{ sides: 10, count: 2 }],
      }),
    ).rejects.toThrow(
      "A dice roll can only be linked to a CHARACTER-category entity.",
    );
  });

  describe("session-less rolls", () => {
    it("rolls dice with no session, resolving membership via campaignId directly", async () => {
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(makeMember("user-1", "PLAYER"));

      const diceRoll = await service.rollDice({
        campaignId: "campaign-1",
        rollerUserId: "user-1",
        groups: [{ sides: 10, count: 6 }],
      });

      expect(diceRoll.SessionId).toBeNull();
      expect(diceRoll.CampaignId).toBe("campaign-1");
      expect(sessionRepository.findById).not.toHaveBeenCalled();
      expect(
        campaignMemberRepository.findByCampaignAndUser,
      ).toHaveBeenCalledWith("campaign-1", UserId.fromString("user-1"));
    });

    it("rejects a roller who isn't a member of the campaign", async () => {
      vi.mocked(
        campaignMemberRepository.findByCampaignAndUser,
      ).mockResolvedValue(null);

      await expect(
        service.rollDice({
          campaignId: "campaign-1",
          rollerUserId: "outsider",
          groups: [{ sides: 10, count: 6 }],
        }),
      ).rejects.toThrow("Roller is not a member of this campaign.");
    });
  });

  describe("listCampaignRolls", () => {
    it("delegates to the repository with a null cursor when before is omitted", async () => {
      const page = { rolls: [], hasMore: false };
      vi.mocked(diceRollRepository.findByCampaignPage).mockResolvedValue(page);

      const result = await service.listCampaignRolls(
        "campaign-1",
        undefined,
        30,
      );

      expect(diceRollRepository.findByCampaignPage).toHaveBeenCalledWith(
        "campaign-1",
        null,
        30,
        null,
      );
      expect(result).toBe(page);
    });

    it("passes an entity filter through to the repository", async () => {
      const page = { rolls: [], hasMore: false };
      vi.mocked(diceRollRepository.findByCampaignPage).mockResolvedValue(page);

      await service.listCampaignRolls("campaign-1", undefined, 30, "entity-1");

      expect(diceRollRepository.findByCampaignPage).toHaveBeenCalledWith(
        "campaign-1",
        null,
        30,
        "entity-1",
      );
    });

    it("passes a before cursor Date through to the repository", async () => {
      const page = { rolls: [], hasMore: true };
      vi.mocked(diceRollRepository.findByCampaignPage).mockResolvedValue(page);

      await service.listCampaignRolls(
        "campaign-1",
        new Date("2026-01-01T00:00:00.000Z"),
        30,
      );

      expect(diceRollRepository.findByCampaignPage).toHaveBeenCalledWith(
        "campaign-1",
        new Date("2026-01-01T00:00:00.000Z"),
        30,
        null,
      );
    });

    it("clamps an over-large limit before it reaches the repository", async () => {
      const page = { rolls: [], hasMore: false };
      vi.mocked(diceRollRepository.findByCampaignPage).mockResolvedValue(page);

      await service.listCampaignRolls("campaign-1", undefined, 100000000);

      expect(diceRollRepository.findByCampaignPage).toHaveBeenCalledWith(
        "campaign-1",
        null,
        100,
        null,
      );
    });

    it("floors a zero or negative limit to at least one", async () => {
      const page = { rolls: [], hasMore: false };
      vi.mocked(diceRollRepository.findByCampaignPage).mockResolvedValue(page);

      await service.listCampaignRolls("campaign-1", undefined, -5);

      expect(diceRollRepository.findByCampaignPage).toHaveBeenCalledWith(
        "campaign-1",
        null,
        1,
        null,
      );
    });
  });

  describe("readableMetadataJson", () => {
    function rollOf(kind: string | null, metadataJson: string | null) {
      return DiceRoll.roll({
        campaignId: "campaign-1",
        rollerUserId: "user-1",
        kind,
        metadataJson,
        groups: [{ sides: 100, count: 1 }],
      });
    }

    it("serves the stored payload to a viewer who may read the sheet", () => {
      const roll = rollOf(
        "lanternfall:skillCheck",
        JSON.stringify({ value: 65 }),
      );
      expect(service.readableMetadataJson(roll, true)).toBe(
        JSON.stringify({ value: 65 }),
      );
    });

    it("runs the kind's redactor for a viewer who may not", () => {
      const roll = rollOf(
        "lanternfall:skillCheck",
        JSON.stringify({ skill: "Keen Eyes", value: 65 }),
      );
      expect(JSON.parse(service.readableMetadataJson(roll, false)!)).toEqual({
        skill: "Keen Eyes",
        redacted: true,
        total: roll.Total,
      });
    });

    it("serves a kind without a redactor as stored", () => {
      const roll = rollOf("lanternfall:damage", JSON.stringify({ n: 3 }));
      expect(service.readableMetadataJson(roll, false)).toBe(
        JSON.stringify({ n: 3 }),
      );
    });

    it("serves a roll naming a kind nothing registers as stored", () => {
      const roll = rollOf("other-system:skillCheck", JSON.stringify({ v: 1 }));
      expect(service.readableMetadataJson(roll, false)).toBe(
        JSON.stringify({ v: 1 }),
      );
    });
  });
});
