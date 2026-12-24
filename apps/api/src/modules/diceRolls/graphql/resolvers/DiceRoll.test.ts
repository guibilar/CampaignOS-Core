import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  DiceRoll as DomainDiceRoll,
  Entity as DomainEntity,
  EntityCategory,
  EntityVisibility,
  User,
} from "@campaignos/domain";
import { DiceRoll } from "./DiceRoll";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { EntityService } from "../../../entities/application/EntityService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";

const authenticatedUser = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});

const playerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "PLAYER",
});

const storytellerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "STORYTELLER",
});

function makeEntity(visibility: EntityVisibility): DomainEntity {
  return DomainEntity.create({
    campaignId: "campaign-1",
    type: "Character",
    category: EntityCategory.CHARACTER,
    name: "The Hidden One",
    visibility,
  });
}

function makeDiceRoll(entityId: string | null): DomainDiceRoll {
  return DomainDiceRoll.roll({
    campaignId: "campaign-1",
    rollerUserId: authenticatedUser.Id.toString(),
    entityId,
    groups: [{ sides: 20, count: 1 }],
  });
}

function makeContext({
  findEntity = vi.fn().mockResolvedValue(null),
  getMembership = vi.fn().mockResolvedValue(playerMembership),
  currentUser = authenticatedUser as User | null,
} = {}) {
  const entityService = { findEntity } as unknown as EntityService;
  const campaignMemberService = {
    getMembership,
  } as unknown as CampaignMemberService;

  return {
    context: {
      requestCache: new RequestCache(entityService, campaignMemberService),
      currentUser,
    } as GraphQLContext,
    findEntity,
    getMembership,
  };
}

describe("diceRoll DiceRoll.entity", () => {
  it("returns null when the roll has no linked entity", async () => {
    const diceRoll = makeDiceRoll(null);
    const { context, findEntity } = makeContext();

    await expect(DiceRoll.entity(diceRoll, {}, context)).resolves.toBeNull();
    expect(findEntity).not.toHaveBeenCalled();
  });

  it("returns null when the linked entity no longer exists", async () => {
    const entity = makeEntity(EntityVisibility.PUBLIC);
    const diceRoll = makeDiceRoll(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(null),
    });

    await expect(DiceRoll.entity(diceRoll, {}, context)).resolves.toBeNull();
  });

  it("hides a STORYTELLER-only entity from a PLAYER", async () => {
    const entity = makeEntity(EntityVisibility.STORYTELLER);
    const diceRoll = makeDiceRoll(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(playerMembership),
    });

    await expect(DiceRoll.entity(diceRoll, {}, context)).resolves.toBeNull();
  });

  it("hides a PRIVATE entity from a PLAYER", async () => {
    const entity = makeEntity(EntityVisibility.PRIVATE);
    const diceRoll = makeDiceRoll(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(playerMembership),
    });

    await expect(DiceRoll.entity(diceRoll, {}, context)).resolves.toBeNull();
  });

  it("returns null when the viewer has no membership in the entity's campaign", async () => {
    const entity = makeEntity(EntityVisibility.PUBLIC);
    const diceRoll = makeDiceRoll(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(null),
    });

    await expect(DiceRoll.entity(diceRoll, {}, context)).resolves.toBeNull();
  });

  it("returns a PUBLIC entity to a PLAYER", async () => {
    const entity = makeEntity(EntityVisibility.PUBLIC);
    const diceRoll = makeDiceRoll(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(playerMembership),
    });

    await expect(DiceRoll.entity(diceRoll, {}, context)).resolves.toBe(entity);
  });

  it("returns a STORYTELLER-only entity to a STORYTELLER", async () => {
    const entity = makeEntity(EntityVisibility.STORYTELLER);
    const diceRoll = makeDiceRoll(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(storytellerMembership),
    });

    await expect(DiceRoll.entity(diceRoll, {}, context)).resolves.toBe(entity);
  });
});

describe("diceRoll DiceRoll.entityId", () => {
  it("returns null when the roll has no linked entity", async () => {
    const diceRoll = makeDiceRoll(null);
    const { context } = makeContext();

    await expect(DiceRoll.entityId(diceRoll, {}, context)).resolves.toBeNull();
  });

  it("hides the id of a STORYTELLER-only entity from a PLAYER, so a non-viewer gets null for both the object and its id", async () => {
    const entity = makeEntity(EntityVisibility.STORYTELLER);
    const diceRoll = makeDiceRoll(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(playerMembership),
    });

    await expect(DiceRoll.entity(diceRoll, {}, context)).resolves.toBeNull();
    await expect(DiceRoll.entityId(diceRoll, {}, context)).resolves.toBeNull();
  });

  it("returns the id of a PUBLIC entity to a PLAYER", async () => {
    const entity = makeEntity(EntityVisibility.PUBLIC);
    const diceRoll = makeDiceRoll(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(playerMembership),
    });

    await expect(DiceRoll.entityId(diceRoll, {}, context)).resolves.toBe(
      entity.Id.toString(),
    );
  });

  it("returns the id of a STORYTELLER-only entity to a STORYTELLER", async () => {
    const entity = makeEntity(EntityVisibility.STORYTELLER);
    const diceRoll = makeDiceRoll(entity.Id.toString());
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(storytellerMembership),
    });

    await expect(DiceRoll.entityId(diceRoll, {}, context)).resolves.toBe(
      entity.Id.toString(),
    );
  });
});

describe("diceRoll DiceRoll.metadataJson", () => {
  const STORED = JSON.stringify({ skill: "Keen Eyes", value: 65 });

  function rollWithMetadata(entityId: string | null) {
    return DomainDiceRoll.roll({
      campaignId: "campaign-1",
      rollerUserId: authenticatedUser.Id.toString(),
      entityId,
      kind: "some-system:skillCheck",
      metadataJson: STORED,
      groups: [{ sides: 100, count: 1 }],
    });
  }

  function withService(
    context: GraphQLContext,
    deletedEntityAccess: unknown = null,
  ) {
    const readableMetadataJson = vi.fn(
      (roll: DomainDiceRoll, canViewSheet: boolean) =>
        canViewSheet ? roll.MetadataJson : "REDACTED",
    );
    context.diceRollService = {
      readableMetadataJson,
      findLinkedEntityAccess: vi.fn().mockResolvedValue(deletedEntityAccess),
    } as unknown as GraphQLContext["diceRollService"];
    return readableMetadataJson;
  }

  it("serves a roll with no linked entity whole", async () => {
    const { context } = makeContext();
    const readable = withService(context);
    await expect(
      DiceRoll.metadataJson(rollWithMetadata(null), {}, context),
    ).resolves.toBe(STORED);
    expect(readable).toHaveBeenCalledWith(expect.anything(), true);
  });

  // The Combat window drops the entity link from a concealed (HIDDEN/MASKED)
  // combatant's rolls so the log doesn't name it — but the roll still carries
  // the monster's skill value. An entity-less roll is only served whole when
  // it can't be a Storyteller's.
  describe("entity-less kinded rolls", () => {
    const keeper = User.create({
      email: "keeper@example.com",
      password: "hashed-password-placeholder",
    });
    const otherPlayer = User.create({
      email: "other@example.com",
      password: "hashed-password-placeholder",
    });

    function rollBy(
      rollerUserId: string,
      kind: string | null = "some-system:skillCheck",
    ) {
      return DomainDiceRoll.roll({
        campaignId: "campaign-1",
        rollerUserId,
        entityId: null,
        kind,
        metadataJson: kind ? STORED : null,
        groups: [{ sides: 100, count: 1 }],
      });
    }

    function membershipsBy(roles: Record<string, string | null>) {
      return vi.fn(async (_campaignId: string, userId: string) => {
        const role = roles[userId];
        return role
          ? CampaignMember.create({
              campaignId: "campaign-1",
              userId: role === "self" ? authenticatedUser.Id : keeper.Id,
              role: (role === "self" ? "PLAYER" : role) as "PLAYER",
            })
          : null;
      });
    }

    it("redacts a Storyteller-tier roller's roll for a PLAYER viewer", async () => {
      const { context } = makeContext({
        getMembership: membershipsBy({
          [authenticatedUser.Id.toString()]: "PLAYER",
          [keeper.Id.toString()]: "STORYTELLER",
        }),
      });
      withService(context);
      await expect(
        DiceRoll.metadataJson(rollBy(keeper.Id.toString()), {}, context),
      ).resolves.toBe("REDACTED");
    });

    // A Player's unlinked roll carries their own sheet values, which another
    // Player may not read any more than they may read the sheet itself.
    it("redacts another player's roll for a PLAYER viewer", async () => {
      const { context } = makeContext({
        getMembership: membershipsBy({
          [authenticatedUser.Id.toString()]: "PLAYER",
          [otherPlayer.Id.toString()]: "PLAYER",
        }),
      });
      withService(context);
      await expect(
        DiceRoll.metadataJson(rollBy(otherPlayer.Id.toString()), {}, context),
      ).resolves.toBe("REDACTED");
    });

    // Judged by the roller's role *now*, a Co-Storyteller demoted to Player
    // had every concealed-combatant roll they ever made unredacted.
    it("keeps a demoted Storyteller's old rolls redacted", async () => {
      const { context } = makeContext({
        getMembership: membershipsBy({
          [authenticatedUser.Id.toString()]: "PLAYER",
          [keeper.Id.toString()]: "PLAYER",
        }),
      });
      withService(context);
      await expect(
        DiceRoll.metadataJson(rollBy(keeper.Id.toString()), {}, context),
      ).resolves.toBe("REDACTED");
    });

    it("serves the roller their own roll whole", async () => {
      const { context } = makeContext({
        getMembership: membershipsBy({
          [authenticatedUser.Id.toString()]: "PLAYER",
        }),
      });
      withService(context);
      await expect(
        DiceRoll.metadataJson(
          rollBy(authenticatedUser.Id.toString()),
          {},
          context,
        ),
      ).resolves.toBe(STORED);
    });

    it("serves a Storyteller's roll whole to a Storyteller-tier viewer", async () => {
      const { context } = makeContext({
        getMembership: membershipsBy({
          [authenticatedUser.Id.toString()]: "CO_STORYTELLER",
          [keeper.Id.toString()]: "STORYTELLER",
        }),
      });
      withService(context);
      await expect(
        DiceRoll.metadataJson(rollBy(keeper.Id.toString()), {}, context),
      ).resolves.toBe(STORED);
    });

    it("fails closed when the roller is no longer a member", async () => {
      const { context } = makeContext({
        getMembership: membershipsBy({
          [authenticatedUser.Id.toString()]: "PLAYER",
        }),
      });
      withService(context);
      await expect(
        DiceRoll.metadataJson(rollBy(keeper.Id.toString()), {}, context),
      ).resolves.toBe("REDACTED");
    });

    it("serves an unkinded roll whole (nothing to redact)", async () => {
      const { context } = makeContext({
        getMembership: membershipsBy({
          [authenticatedUser.Id.toString()]: "PLAYER",
          [keeper.Id.toString()]: "STORYTELLER",
        }),
      });
      withService(context);
      await expect(
        DiceRoll.metadataJson(rollBy(keeper.Id.toString(), null), {}, context),
      ).resolves.toBeNull();
    });
  });

  describe("a roll for a soft-deleted entity", () => {
    function deletedAccess(ownerUserId: string | null) {
      return {
        Visibility: EntityVisibility.PRIVATE,
        OwnerUserId: ownerUserId,
        Category: EntityCategory.CHARACTER,
        SheetPublic: false,
      };
    }

    it("is never redacted for a Storyteller-tier viewer", async () => {
      const { context } = makeContext({
        getMembership: vi.fn().mockResolvedValue(storytellerMembership),
      });
      withService(context, deletedAccess(null));
      await expect(
        DiceRoll.metadataJson(rollWithMetadata("entity-gone"), {}, context),
      ).resolves.toBe(STORED);
    });

    it("is served whole to the player who owned the character", async () => {
      const { context } = makeContext();
      withService(context, deletedAccess(authenticatedUser.Id.toString()));
      await expect(
        DiceRoll.metadataJson(rollWithMetadata("entity-gone"), {}, context),
      ).resolves.toBe(STORED);
    });

    it("stays redacted for any other player", async () => {
      const { context } = makeContext();
      withService(context, deletedAccess("someone-else"));
      await expect(
        DiceRoll.metadataJson(rollWithMetadata("entity-gone"), {}, context),
      ).resolves.toBe("REDACTED");
    });

    it("fails closed when the entity row is gone entirely", async () => {
      const { context } = makeContext();
      withService(context, null);
      await expect(
        DiceRoll.metadataJson(rollWithMetadata("entity-gone"), {}, context),
      ).resolves.toBe("REDACTED");
    });
  });

  // A Storyteller's skill check for a public NPC: the player may see the entity
  // but not its sheet, so the roll's payload must not carry the skill value.
  it("redacts for a PLAYER who can see the NPC but not its sheet", async () => {
    const entity = makeEntity(EntityVisibility.PUBLIC);
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(playerMembership),
    });
    withService(context);
    await expect(
      DiceRoll.metadataJson(
        rollWithMetadata(entity.Id.toString()),
        {},
        context,
      ),
    ).resolves.toBe("REDACTED");
  });

  it("redacts for a viewer who cannot see the entity at all", async () => {
    const entity = makeEntity(EntityVisibility.STORYTELLER);
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(playerMembership),
    });
    withService(context);
    await expect(
      DiceRoll.metadataJson(
        rollWithMetadata(entity.Id.toString()),
        {},
        context,
      ),
    ).resolves.toBe("REDACTED");
  });

  it("serves the full payload to a writer", async () => {
    const entity = makeEntity(EntityVisibility.PUBLIC);
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(storytellerMembership),
    });
    withService(context);
    await expect(
      DiceRoll.metadataJson(
        rollWithMetadata(entity.Id.toString()),
        {},
        context,
      ),
    ).resolves.toBe(STORED);
  });

  it("serves the full payload to the player who owns the character", async () => {
    const entity = DomainEntity.create({
      campaignId: "campaign-1",
      type: "Character",
      category: EntityCategory.CHARACTER,
      name: "Mine",
      visibility: EntityVisibility.PUBLIC,
      isPlayerCharacter: true,
      ownerUserId: authenticatedUser.Id.toString(),
    });
    const { context } = makeContext({
      findEntity: vi.fn().mockResolvedValue(entity),
      getMembership: vi.fn().mockResolvedValue(playerMembership),
    });
    withService(context);
    await expect(
      DiceRoll.metadataJson(
        rollWithMetadata(entity.Id.toString()),
        {},
        context,
      ),
    ).resolves.toBe(STORED);
  });
});
