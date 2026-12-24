import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  MapVisibility,
  NotFoundError,
  Territory,
  TerritoryId,
} from "@campaignos/domain";
import { prisma } from "@campaignos/database";
import { PrismaTerritoryRepository } from "./PrismaTerritoryRepository";

const repository = new PrismaTerritoryRepository();
const createdCampaignIds: string[] = [];

const geometry = {
  type: "Polygon",
  coordinates: [
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [0, 0],
    ],
  ],
};

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

async function createMap(campaignId: string): Promise<string> {
  const map = await prisma.map.create({
    data: { id: randomUUID(), campaignId, name: "Main Map" },
  });
  return map.id;
}

afterEach(async () => {
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
});

describe("PrismaTerritoryRepository", () => {
  it("creates a territory and finds it by id", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const territory = Territory.create({
      campaignId,
      mapId,
      name: "Thornwood",
      type: "region",
      geometry,
    });

    await repository.create(territory);
    const found = await repository.findById(territory.Id);

    expect(found).not.toBeNull();
    expect(found?.Id.equals(territory.Id)).toBe(true);
    expect(found?.CampaignId).toBe(campaignId);
    expect(found?.MapId).toBe(mapId);
    expect(found?.Name).toBe("Thornwood");
    expect(found?.Geometry).toEqual(geometry);
  });

  it("returns null when the territory does not exist", async () => {
    const found = await repository.findById(TerritoryId.create());

    expect(found).toBeNull();
  });

  it("lists territories for a map", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const first = Territory.create({
      campaignId,
      mapId,
      name: "Thornwood",
      type: "region",
      geometry,
    });
    const second = Territory.create({
      campaignId,
      mapId,
      name: "Old Town",
      type: "district",
      geometry,
    });
    await repository.create(first);
    await repository.create(second);

    const territories = await repository.findPageByMap(mapId, { limit: 500 });

    expect(territories.map((t) => t.Id.toString()).sort()).toEqual(
      [first.Id.toString(), second.Id.toString()].sort(),
    );
  });

  it("updates a territory", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const territory = Territory.create({
      campaignId,
      mapId,
      name: "Thornwood",
      type: "region",
      geometry,
    });
    await repository.create(territory);

    territory.rename("Blackwood");
    territory.changeType("district");
    await repository.update(territory);

    const found = await repository.findById(territory.Id);
    expect(found?.Name).toBe("Blackwood");
    expect(found?.Type).toBe("district");
  });

  it("deletes a territory", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const territory = Territory.create({
      campaignId,
      mapId,
      name: "Thornwood",
      type: "region",
      geometry,
    });
    await repository.create(territory);

    await repository.delete(territory.Id);

    const found = await repository.findById(territory.Id);
    expect(found).toBeNull();
  });

  it("a stale edit keeps a concurrent change to another column", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const territory = Territory.create({
      campaignId,
      mapId,
      name: "Thornwood",
      type: "region",
      geometry,
    });
    await repository.create(territory);

    const renaming = (await repository.findById(territory.Id))!;
    const describing = (await repository.findById(territory.Id))!;
    describing.changeDescription("Haunted.");
    await repository.update(describing);
    renaming.rename("Blackwood");
    await repository.update(renaming);

    const found = await repository.findById(territory.Id);
    expect(found?.Name).toBe("Blackwood");
    expect(found?.Description).toBe("Haunted.");
  });

  it("an edit or delete after a delete is a NotFoundError, not a masked 500", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const territory = Territory.create({
      campaignId,
      mapId,
      name: "Thornwood",
      type: "region",
      geometry,
    });
    await repository.create(territory);
    const stale = (await repository.findById(territory.Id))!;
    await repository.delete(territory.Id);

    stale.rename("Blackwood");
    await expect(repository.update(stale)).rejects.toThrow(NotFoundError);
    await expect(repository.delete(territory.Id)).rejects.toThrow(
      NotFoundError,
    );
  });

  it("cascades when the map is deleted", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const territory = Territory.create({
      campaignId,
      mapId,
      name: "Thornwood",
      type: "region",
      geometry,
    });
    await repository.create(territory);

    await prisma.map.delete({ where: { id: mapId } });

    const found = await repository.findById(territory.Id);
    expect(found).toBeNull();
  });
});

describe("PrismaTerritoryRepository.findPageByMap", () => {
  const BASE = Date.parse("2026-01-01T00:00:00.000Z");

  async function seed(mapId: string, campaignId: string, count: number) {
    const ids = Array.from({ length: count }, () => randomUUID());
    await prisma.territory.createMany({
      data: ids.map((id, i) => ({
        id,
        campaignId,
        mapId,
        name: `region-${i}`,
        type: "region",
        geometry,
        createdAt: new Date(BASE + i * 1000),
      })),
    });
    return ids;
  }

  async function drain(mapId: string, limit: number): Promise<string[]> {
    const out: string[] = [];
    let afterId: string | undefined;
    for (let guard = 0; guard < 50; guard += 1) {
      const page = await repository.findPageByMap(mapId, { afterId, limit });
      out.push(...page.map((t) => t.Id.toString()));
      if (page.length < limit) {
        return out;
      }
      afterId = page[page.length - 1].Id.toString();
    }
    throw new Error("did not terminate");
  }

  it("does not drop the newest territories of a map with more than 500", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const ids = await seed(mapId, campaignId, 620);

    const first = await repository.findPageByMap(mapId, { limit: 500 });
    expect(first).toHaveLength(500);

    expect(await drain(mapId, 500)).toEqual(ids);
  });

  it("pages stably across territories sharing one createdAt", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    await prisma.territory.createMany({
      data: Array.from({ length: 25 }, (_, i) => ({
        id: randomUUID(),
        campaignId,
        mapId,
        name: `tie-${i}`,
        type: "region",
        geometry,
        createdAt: new Date(BASE),
      })),
    });

    const got = await drain(mapId, 7);

    expect(got).toHaveLength(25);
    expect(new Set(got).size).toBe(25);
  });

  it("rejects a cursor from another map", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const otherMapId = await createMap(campaignId);
    const [other] = await seed(otherMapId, campaignId, 1);

    await expect(
      repository.findPageByMap(mapId, { afterId: other, limit: 10 }),
    ).rejects.toThrow(NotFoundError);
  });
});

describe("PrismaTerritoryRepository — visibility", () => {
  it("filters pages and Map Appearances by feature and map visibility", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const hiddenMapId = (
      await prisma.map.create({
        data: {
          id: randomUUID(),
          campaignId,
          name: "Undercroft",
          visibility: "STORYTELLER",
        },
      })
    ).id;
    const entity = await prisma.entity.create({
      data: {
        id: randomUUID(),
        campaignId,
        name: `Guild ${randomUUID()}`,
        type: "Guild",
        category: "ORGANIZATION",
      },
    });
    const make = (name: string, onMap: string, visibility?: MapVisibility) =>
      Territory.create({
        campaignId,
        mapId: onMap,
        name,
        type: "region",
        geometry,
        entityId: entity.id,
        visibility,
      });
    await repository.create(
      make("Secret ward", mapId, MapVisibility.STORYTELLER),
    );
    await repository.create(make("Market ward", mapId));
    await repository.create(make("Sewers", hiddenMapId));

    const page = await repository.findPageByMap(mapId, {
      limit: 1,
      visibilities: [MapVisibility.PUBLIC],
    });
    expect(page.map((t) => t.Name)).toEqual(["Market ward"]);

    const appearances = await repository.findByEntity(entity.id, [
      MapVisibility.PUBLIC,
    ]);
    expect(appearances.map((t) => t.Name)).toEqual(["Market ward"]);
    expect(await repository.findByEntity(entity.id, null)).toHaveLength(3);
  });
});
