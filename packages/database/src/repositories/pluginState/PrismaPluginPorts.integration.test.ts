// Integration tests for the three read ports packages/database implements for
// plugin state handlers: the entity directory, the dice-roll log and the
// per-plugin sheet reader. Every
// row hangs off a campaign or a user created here, and the afterEach deletes
// those (the cascades take the rest).
import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../client";
import { campaignDiceRollLog } from "./PrismaCampaignDiceRollLog";
import { campaignEntityDirectory } from "./PrismaCampaignEntityDirectory";
import { createCampaignEntitySheets } from "./PrismaCampaignEntitySheets";

const campaignIds: string[] = [];
const userIds: string[] = [];

async function createTestCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  campaignIds.push(campaign.id);
  return campaign.id;
}

async function createTestUser(): Promise<string> {
  const id = randomUUID();
  await prisma.user.create({
    data: {
      id,
      email: `enc-${id}`,
      emailHash: `hash-${id}`,
      password: "x".repeat(60),
      campaignOsNumber: id.replace(/-/g, "").slice(0, 16),
      displayName: `Test ${id.slice(0, 6)}`,
    },
  });
  userIds.push(id);
  return id;
}

async function createTestCharacter(
  campaignId: string,
  options: {
    ownerUserId?: string | null;
    deleted?: boolean;
    type?: string;
    extensionValues?: Record<string, unknown>;
  } = {},
): Promise<string> {
  const entity = await prisma.entity.create({
    data: {
      campaignId,
      type: options.type ?? "Wayfarer",
      extensionValues: (options.extensionValues ?? {}) as never,
      category: "CHARACTER",
      isPlayerCharacter: options.ownerUserId != null,
      hiddenFromGraph: false,
      ownerUserId: options.ownerUserId ?? null,
      name: `character-${randomUUID()}`,
      deletedAt: options.deleted ? new Date() : null,
    },
  });
  return entity.id;
}

async function cleanupPluginPortRows(): Promise<void> {
  if (campaignIds.length > 0) {
    await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
    campaignIds.length = 0;
  }
  if (userIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    userIds.length = 0;
  }
}

afterEach(cleanupPluginPortRows);

describe("campaignEntityDirectory.entityIdsIn", () => {
  it("keeps only live entities of the given campaign", async () => {
    const campaignId = await createTestCampaign();
    const otherCampaignId = await createTestCampaign();
    const mine = await createTestCharacter(campaignId);
    const deleted = await createTestCharacter(campaignId, { deleted: true });
    const foreign = await createTestCharacter(otherCampaignId);

    const result = await campaignEntityDirectory.entityIdsIn(campaignId, [
      mine,
      deleted,
      foreign,
      randomUUID(),
    ]);

    expect(result).toEqual([mine]);
  });
});

describe("campaignEntityDirectory.entityIdsOwnedBy", () => {
  it("returns the ids the user owns in that campaign", async () => {
    const campaignId = await createTestCampaign();
    const player = await createTestUser();
    const otherPlayer = await createTestUser();
    const own = await createTestCharacter(campaignId, { ownerUserId: player });
    const theirs = await createTestCharacter(campaignId, {
      ownerUserId: otherPlayer,
    });
    const unowned = await createTestCharacter(campaignId);

    const result = await campaignEntityDirectory.entityIdsOwnedBy(
      campaignId,
      player,
      [own, theirs, unowned],
    );

    expect(result).toEqual([own]);
  });

  it("owns nothing in another campaign, nor once the character is deleted", async () => {
    const campaignId = await createTestCampaign();
    const otherCampaignId = await createTestCampaign();
    const player = await createTestUser();
    const elsewhere = await createTestCharacter(otherCampaignId, {
      ownerUserId: player,
    });
    const deleted = await createTestCharacter(campaignId, {
      ownerUserId: player,
      deleted: true,
    });

    expect(
      await campaignEntityDirectory.entityIdsOwnedBy(campaignId, player, [
        elsewhere,
        deleted,
      ]),
    ).toEqual([]);
  });

  it("answers an empty list or an empty user without querying", async () => {
    const campaignId = await createTestCampaign();
    const player = await createTestUser();
    const own = await createTestCharacter(campaignId, { ownerUserId: player });

    expect(
      await campaignEntityDirectory.entityIdsOwnedBy(campaignId, player, []),
    ).toEqual([]);
    expect(
      await campaignEntityDirectory.entityIdsOwnedBy(campaignId, "", [own]),
    ).toEqual([]);
  });
});

async function createRoll(
  campaignId: string,
  rollerUserId: string,
  overrides: Partial<{
    entityId: string | null;
    groups: unknown;
    kind: string | null;
    metadataJson: string | null;
    createdAt: Date;
  }> = {},
): Promise<string> {
  const row = await prisma.diceRoll.create({
    data: {
      campaignId,
      rollerUserId,
      entityId: overrides.entityId ?? null,
      kind: overrides.kind === undefined ? "p:check" : overrides.kind,
      metadataJson:
        overrides.metadataJson === undefined
          ? '{"skillValue":50}'
          : overrides.metadataJson,
      groups: (overrides.groups ?? [
        { sides: 100, count: 1, sign: 1, results: [42] },
      ]) as never,
      modifier: 0,
      total: 42,
      visibility: "PUBLIC",
      ...(overrides.createdAt ? { createdAt: overrides.createdAt } : {}),
    },
  });
  return row.id;
}

describe("campaignDiceRollLog.findRoll", () => {
  it("reads back the roll as the server stored it", async () => {
    const campaignId = await createTestCampaign();
    const roller = await createTestUser();
    const entityId = await createTestCharacter(campaignId, {
      ownerUserId: roller,
    });
    const rollId = await createRoll(campaignId, roller, { entityId });

    const roll = await campaignDiceRollLog.findRoll(campaignId, rollId);

    expect(roll).toMatchObject({
      id: rollId,
      rollerUserId: roller,
      entityId,
      kind: "p:check",
      metadataJson: '{"skillValue":50}',
      groups: [{ sides: 100, count: 1, sign: 1, results: [42] }],
      modifier: 0,
      total: 42,
    });
    expect(roll?.createdAt).toBeInstanceOf(Date);
  });

  it("answers null for a roll in another campaign, an unknown id, or a malformed one", async () => {
    const campaignId = await createTestCampaign();
    const otherCampaignId = await createTestCampaign();
    const roller = await createTestUser();
    const foreign = await createRoll(otherCampaignId, roller);

    expect(await campaignDiceRollLog.findRoll(campaignId, foreign)).toBeNull();
    expect(
      await campaignDiceRollLog.findRoll(campaignId, randomUUID()),
    ).toBeNull();
    expect(await campaignDiceRollLog.findRoll(campaignId, "")).toBeNull();
    expect(
      await campaignDiceRollLog.findRoll(campaignId, "x".repeat(500)),
    ).toBeNull();
  });

  it("fails closed on groups it cannot read", async () => {
    const campaignId = await createTestCampaign();
    const roller = await createTestUser();
    const rollId = await createRoll(campaignId, roller, {
      groups: [{ sides: 100, count: 1, results: ["42"] }],
    });

    expect(await campaignDiceRollLog.findRoll(campaignId, rollId)).toBeNull();
  });
});

describe("campaignDiceRollLog.rollsSince", () => {
  const T0 = new Date("2026-11-15T12:00:00.000Z");
  const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

  it("returns one roller's rolls of one kind for one entity since the instant, earliest first", async () => {
    const campaignId = await createTestCampaign();
    const otherCampaignId = await createTestCampaign();
    const roller = await createTestUser();
    const someoneElse = await createTestUser();
    const entityId = await createTestCharacter(campaignId, {
      ownerUserId: roller,
    });
    const otherEntity = await createTestCharacter(campaignId);

    const before = await createRoll(campaignId, roller, {
      entityId,
      createdAt: at(-1),
    });
    const second = await createRoll(campaignId, roller, {
      entityId,
      createdAt: at(5),
    });
    const first = await createRoll(campaignId, roller, {
      entityId,
      createdAt: at(0),
    });
    await createRoll(campaignId, roller, {
      entityId,
      kind: "p:other",
      createdAt: at(1),
    });
    await createRoll(campaignId, roller, {
      entityId: otherEntity,
      createdAt: at(1),
    });
    await createRoll(campaignId, roller, { entityId: null, createdAt: at(1) });
    await createRoll(campaignId, someoneElse, { entityId, createdAt: at(1) });
    await createRoll(otherCampaignId, roller, { entityId, createdAt: at(1) });

    const rolls = await campaignDiceRollLog.rollsSince(campaignId, {
      rollerUserId: roller,
      entityId,
      kind: "p:check",
      since: T0,
      limit: 10,
    });

    expect(rolls.map((roll) => roll.id)).toEqual([first, second]);
    expect(rolls.map((roll) => roll.id)).not.toContain(before);
    expect(rolls[0]).toMatchObject({ rollerUserId: roller, entityId });
  });

  it("matches only unattributed rolls for a null entity, and honours the limit", async () => {
    const campaignId = await createTestCampaign();
    const roller = await createTestUser();
    const entityId = await createTestCharacter(campaignId);
    await createRoll(campaignId, roller, { entityId, createdAt: at(1) });
    const a = await createRoll(campaignId, roller, {
      entityId: null,
      createdAt: at(2),
    });
    await createRoll(campaignId, roller, { entityId: null, createdAt: at(3) });

    const rolls = await campaignDiceRollLog.rollsSince(campaignId, {
      rollerUserId: roller,
      entityId: null,
      kind: "p:check",
      since: T0,
      limit: 1,
    });

    expect(rolls.map((roll) => roll.id)).toEqual([a]);
  });

  it("answers nothing for a zero limit or an empty roller, and skips unreadable rows", async () => {
    const campaignId = await createTestCampaign();
    const roller = await createTestUser();
    await createRoll(campaignId, roller, {
      createdAt: at(1),
      groups: [{ sides: 100, count: 1, results: ["42"] }],
    });
    const readable = await createRoll(campaignId, roller, {
      createdAt: at(2),
    });
    const query = {
      rollerUserId: roller,
      entityId: null,
      kind: "p:check",
      since: T0,
      limit: 10,
    };

    expect(
      (await campaignDiceRollLog.rollsSince(campaignId, query)).map(
        (roll) => roll.id,
      ),
    ).toEqual([readable]);
    expect(
      await campaignDiceRollLog.rollsSince(campaignId, { ...query, limit: 0 }),
    ).toEqual([]);
    expect(
      await campaignDiceRollLog.rollsSince(campaignId, {
        ...query,
        rollerUserId: "",
      }),
    ).toEqual([]);
  });
});

describe("createCampaignEntitySheets.sheetValues", () => {
  it("reads the scalar sheet values of a live entity of one of the plugin's own types", async () => {
    const campaignId = await createTestCampaign();
    const entityId = await createTestCharacter(campaignId, {
      type: "P Hero",
      extensionValues: { dex: 60, occupation: "Doctor", dying: false, x: null },
    });
    const sheets = createCampaignEntitySheets(["P Hero", "P Villain"]);

    expect(await sheets.sheetValues(campaignId, entityId)).toEqual({
      dex: 60,
      occupation: "Doctor",
      dying: false,
      x: null,
    });
  });

  it("answers null for another type, another campaign, a deleted entity or a bad id", async () => {
    const campaignId = await createTestCampaign();
    const otherCampaignId = await createTestCampaign();
    const otherType = await createTestCharacter(campaignId, {
      type: "Someone Else's Type",
      extensionValues: { dex: 1 },
    });
    const foreign = await createTestCharacter(otherCampaignId, {
      type: "P Hero",
    });
    const deleted = await createTestCharacter(campaignId, {
      type: "P Hero",
      deleted: true,
    });
    const sheets = createCampaignEntitySheets(["P Hero"]);

    expect(await sheets.sheetValues(campaignId, otherType)).toBeNull();
    expect(await sheets.sheetValues(campaignId, foreign)).toBeNull();
    expect(await sheets.sheetValues(campaignId, deleted)).toBeNull();
    expect(await sheets.sheetValues(campaignId, randomUUID())).toBeNull();
    expect(await sheets.sheetValues(campaignId, "")).toBeNull();
    expect(await sheets.sheetValues(campaignId, "x".repeat(500))).toBeNull();
  });

  it("reads nothing for a plugin that declares no entity types", async () => {
    const campaignId = await createTestCampaign();
    const entityId = await createTestCharacter(campaignId);

    expect(
      await createCampaignEntitySheets([]).sheetValues(campaignId, entityId),
    ).toBeNull();
  });

  it("drops non-scalar values", async () => {
    const campaignId = await createTestCampaign();
    const entityId = await createTestCharacter(campaignId, {
      type: "P Hero",
      extensionValues: { dex: 60, nested: { a: 1 }, list: [1, 2] },
    });

    expect(
      await createCampaignEntitySheets(["P Hero"]).sheetValues(
        campaignId,
        entityId,
      ),
    ).toEqual({ dex: 60 });
  });
});
