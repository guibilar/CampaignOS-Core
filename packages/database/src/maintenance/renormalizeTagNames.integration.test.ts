// Integration test for the Tag-name data fix. Every row hangs off a campaign
// created here (the run is scoped to those campaigns), and the afterEach
// deletes them — the cascades take the tags and links.
import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../client";
import { renormalizeTagNames } from "./renormalizeTagNames";

const campaignIds: string[] = [];

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  campaignIds.push(campaign.id);
  return campaign.id;
}

async function createEntity(campaignId: string): Promise<string> {
  const entity = await prisma.entity.create({
    data: {
      campaignId,
      type: "npc",
      category: "CHARACTER",
      isPlayerCharacter: false,
      hiddenFromGraph: false,
      name: `entity-${randomUUID()}`,
    },
  });
  return entity.id;
}

let clock = Date.UTC(2026, 0, 1);

async function createTag(
  campaignId: string,
  name: string,
  entityIds: string[] = [],
): Promise<string> {
  clock += 1000;
  const tag = await prisma.tag.create({
    data: { campaignId, name, createdAt: new Date(clock) },
  });
  for (const entityId of entityIds) {
    await prisma.entityTag.create({ data: { entityId, tagId: tag.id } });
  }
  return tag.id;
}

async function tagsOf(campaignId: string) {
  return prisma.tag.findMany({
    where: { campaignId },
    select: {
      id: true,
      name: true,
      entities: { select: { entityId: true } },
    },
    orderBy: { name: "asc" },
  });
}

afterEach(async () => {
  await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
  campaignIds.length = 0;
});

describe("renormalizeTagNames", () => {
  it("merges tags the current rule treats as one, re-pointing their links", async () => {
    const campaignId = await createCampaign();
    const e1 = await createEntity(campaignId);
    const e2 = await createEntity(campaignId);
    const e3 = await createEntity(campaignId);

    // Oldest first: this one survives, and has to take the name a newer
    // collision held until the run.
    const survivor = await createTag(campaignId, "red  herring", [e1]);
    await createTag(campaignId, "red herring", [e1, e2]);
    await createTag(campaignId, "red\therring", [e3]);
    await createTag(campaignId, "fine", [e2]);

    const report = await renormalizeTagNames(prisma, {
      campaignIds: [campaignId],
    });

    const tags = await tagsOf(campaignId);
    expect(tags.map((tag) => tag.name)).toEqual(["fine", "red herring"]);

    const red = tags.find((tag) => tag.name === "red herring")!;
    expect(red.id).toBe(survivor);
    expect(red.entities.map((link) => link.entityId).sort()).toEqual(
      [e1, e2, e3].sort(),
    );
    expect(report).toEqual({
      renamed: 1,
      merged: 2,
      deletedEmpty: 0,
      linksMoved: 2,
      linksDropped: 1,
      failedCampaigns: [],
    });
  });

  it("deletes a tag the current rule empties, along with its links", async () => {
    const campaignId = await createCampaign();
    const entity = await createEntity(campaignId);
    await createTag(campaignId, "​", [entity]);
    await createTag(campaignId, "kept", [entity]);

    const report = await renormalizeTagNames(prisma, {
      campaignIds: [campaignId],
    });

    const tags = await tagsOf(campaignId);
    expect(tags.map((tag) => tag.name)).toEqual(["kept"]);
    expect(await prisma.entityTag.count({ where: { entityId: entity } })).toBe(
      1,
    );
    expect(report.deletedEmpty).toBe(1);
  });

  it("renames a lone stale name in place (NFC, format characters)", async () => {
    const campaignId = await createCampaign();
    const id = await createTag(campaignId, "café⁠ noir");

    await renormalizeTagNames(prisma, { campaignIds: [campaignId] });

    const tags = await tagsOf(campaignId);
    expect(tags).toEqual([{ id, name: "café noir", entities: [] }]);
  });

  it("keeps merges within a campaign", async () => {
    const a = await createCampaign();
    const b = await createCampaign();
    await createTag(a, "red  herring");
    await createTag(b, "red herring");

    await renormalizeTagNames(prisma, { campaignIds: [a, b] });

    expect((await tagsOf(a)).map((tag) => tag.name)).toEqual(["red herring"]);
    expect((await tagsOf(b)).map((tag) => tag.name)).toEqual(["red herring"]);
  });

  it("is a no-op on a second run", async () => {
    const campaignId = await createCampaign();
    const entity = await createEntity(campaignId);
    await createTag(campaignId, "red  herring", [entity]);
    await createTag(campaignId, "red herring", [entity]);

    await renormalizeTagNames(prisma, { campaignIds: [campaignId] });
    const before = await tagsOf(campaignId);
    const report = await renormalizeTagNames(prisma, {
      campaignIds: [campaignId],
    });

    expect(await tagsOf(campaignId)).toEqual(before);
    expect(report).toEqual({
      renamed: 0,
      merged: 0,
      deletedEmpty: 0,
      linksMoved: 0,
      linksDropped: 0,
      failedCampaigns: [],
    });
  });

  it("logs and skips a failing campaign, rolling it back, and fixes the rest", async () => {
    const bad = await createCampaign();
    const good = await createCampaign();
    await createTag(bad, "red  herring");
    await createTag(good, "red  herring");

    const report = await renormalizeTagNames(prisma, {
      campaignIds: [bad, good],
      renormalizeCampaign: async (tx, campaignId) => {
        // Writes something, then fails — the write must not survive.
        await tx.tag.updateMany({
          where: { campaignId },
          data: { name: "half-done" },
        });
        if (campaignId === bad) throw new Error("boom");
        return {
          renamed: 1,
          merged: 0,
          deletedEmpty: 0,
          linksMoved: 0,
          linksDropped: 0,
        };
      },
    });

    expect(report.failedCampaigns).toEqual([
      { campaignId: bad, error: "boom" },
    ]);
    expect(report.renamed).toBe(1);
    expect((await tagsOf(bad)).map((tag) => tag.name)).toEqual([
      "red  herring",
    ]);
    expect((await tagsOf(good)).map((tag) => tag.name)).toEqual(["half-done"]);
  });

  it("fixes a large campaign in one pass within the transaction bounds", async () => {
    const campaignId = await createCampaign();
    const entities = await Promise.all(
      Array.from({ length: 20 }, () => createEntity(campaignId)),
    );
    // 300 stale names, each colliding with a newer clean one sharing half
    // its links: 300 renames, 300 merges, and a mix of moved/dropped links.
    const stale = Array.from({ length: 300 }, (_, i) => ({
      campaignId,
      name: `tag  ${i}`,
      createdAt: new Date(Date.UTC(2025, 0, 1) + i),
    }));
    await prisma.tag.createMany({ data: stale });
    await prisma.tag.createMany({
      data: stale.map((row, i) => ({
        campaignId,
        name: `tag ${i}`,
        createdAt: new Date(Date.UTC(2025, 6, 1) + i),
      })),
    });
    const rows = await prisma.tag.findMany({
      where: { campaignId },
      select: { id: true, name: true },
    });
    const links = rows.flatMap((row) => {
      const i = Number(row.name.split(/\s+/)[1]);
      const clean = row.name === `tag ${i}`;
      return [entities[i % 20], entities[(i + (clean ? 1 : 0)) % 20]]
        .filter((entityId, index, all) => all.indexOf(entityId) === index)
        .map((entityId) => ({ entityId, tagId: row.id }));
    });
    await prisma.entityTag.createMany({ data: links });

    const started = Date.now();
    const report = await renormalizeTagNames(prisma, {
      campaignIds: [campaignId],
    });

    expect(report.failedCampaigns).toEqual([]);
    expect(report.renamed).toBe(300);
    expect(report.merged).toBe(300);
    expect(report.linksMoved + report.linksDropped).toBe(600);
    expect(Date.now() - started).toBeLessThan(5000);
    const tags = await tagsOf(campaignId);
    expect(tags).toHaveLength(300);
    expect(tags.every((tag) => /^tag \d+$/.test(tag.name))).toBe(true);
    expect(
      tags.every(
        (tag) =>
          tag.entities.length ===
          new Set(tag.entities.map((l) => l.entityId)).size,
      ),
    ).toBe(true);
  });
});
