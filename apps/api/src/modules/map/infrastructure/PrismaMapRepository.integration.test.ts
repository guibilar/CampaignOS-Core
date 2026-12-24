import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  GameMap,
  MapVisibility,
  NotFoundError,
  ValidationError,
} from "@campaignos/domain";
import { prisma } from "@campaignos/database";
import { PrismaMapRepository } from "./PrismaMapRepository";

const repository = new PrismaMapRepository();
const createdCampaignIds: string[] = [];

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

afterEach(async () => {
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
});

describe("PrismaMapRepository", () => {
  it("saves a map with no image and finds it by id", async () => {
    const campaignId = await createCampaign();
    const map = GameMap.create({ campaignId, name: "Overworld" });

    await repository.create(map);
    const found = await repository.findById(map.Id.toString());

    expect(found).not.toBeNull();
    expect(found?.Id.equals(map.Id)).toBe(true);
    expect(found?.CampaignId).toBe(campaignId);
    expect(found?.Name).toBe("Overworld");
    expect(found?.ImageUrl).toBeNull();
  });

  it("returns null when the map does not exist", async () => {
    const found = await repository.findById(randomUUID());

    expect(found).toBeNull();
  });

  it("allows more than one map per campaign", async () => {
    const campaignId = await createCampaign();
    const first = GameMap.create({ campaignId, name: "Overworld" });
    const second = GameMap.create({ campaignId, name: "Dungeon Level 2" });

    await repository.create(first);
    await repository.create(second);

    const maps = await repository.listPageByCampaign(campaignId, {
      limit: 500,
    });

    expect(maps.map((m) => m.Id.toString()).sort()).toEqual(
      [first.Id.toString(), second.Id.toString()].sort(),
    );
  });

  it("persists updates in place (rename + set image) on the same id", async () => {
    const campaignId = await createCampaign();
    const map = GameMap.create({ campaignId, name: "Overworld" });
    await repository.create(map);

    map.rename("The Sword Coast");
    map.setImage({
      url: "/uploads/map-1/abc.png",
      fileName: "coast.png",
      mimeType: "image/png",
      sizeBytes: 12345,
      width: 2000,
      height: 1500,
    });
    await repository.update(map);

    const found = await repository.findById(map.Id.toString());
    expect(found?.Name).toBe("The Sword Coast");
    expect(found?.ImageUrl).toBe("/uploads/map-1/abc.png");

    const maps = await repository.listPageByCampaign(campaignId, {
      limit: 500,
    });
    expect(maps).toHaveLength(1);
  });

  it("deletes a map", async () => {
    const campaignId = await createCampaign();
    const map = GameMap.create({ campaignId, name: "Overworld" });
    await repository.create(map);

    await repository.delete(map.Id.toString());

    const found = await repository.findById(map.Id.toString());
    expect(found).toBeNull();
    // A second delete (a concurrent one that lost) is a NotFoundError, not
    // Prisma's P2025 surfacing as an opaque 500.
    await expect(repository.delete(map.Id.toString())).rejects.toThrow(
      NotFoundError,
    );
  });

  const IMAGE = (name: string) => ({
    url: `/uploads/map-x/${name}.png`,
    fileName: `${name}.png`,
    mimeType: "image/png",
    sizeBytes: 100,
    width: 200,
    height: 100,
  });

  it("does not bring a deleted map back when a rename read it before the delete", async () => {
    const campaignId = await createCampaign();
    await repository.create(GameMap.create({ campaignId, name: "Overworld" }));
    const [created] = await repository.listPageByCampaign(campaignId, {
      limit: 10,
    });
    const stale = (await repository.findById(created!.Id.toString()))!;

    await repository.delete(stale.Id.toString());
    stale.rename("Renamed");

    await expect(repository.update(stale)).rejects.toThrow(NotFoundError);
    expect(await repository.findById(stale.Id.toString())).toBeNull();
  });

  it("a rename that read the old image never writes it back over a newer upload", async () => {
    const campaignId = await createCampaign();
    const map = GameMap.create({ campaignId, name: "Overworld" });
    map.setImage(IMAGE("old"));
    await repository.create(map);

    const renaming = (await repository.findById(map.Id.toString()))!;
    const uploading = (await repository.findById(map.Id.toString()))!;
    uploading.setImage(IMAGE("new"));
    await repository.update(uploading);

    renaming.rename("Renamed");
    await repository.update(renaming);

    const found = await repository.findById(map.Id.toString());
    expect(found?.Name).toBe("Renamed");
    expect(found?.ImageUrl).toBe(IMAGE("new").url);
  });

  it("refuses to replace an image someone else already replaced", async () => {
    const campaignId = await createCampaign();
    const map = GameMap.create({ campaignId, name: "Overworld" });
    map.setImage(IMAGE("old"));
    await repository.create(map);

    const first = (await repository.findById(map.Id.toString()))!;
    const second = (await repository.findById(map.Id.toString()))!;
    first.setImage(IMAGE("first"));
    await repository.update(first);

    // second still believes the map holds "old" — writing over "first" would
    // orphan it, and the caller would then unlink "old" a second time.
    second.setImage(IMAGE("second"));
    await expect(repository.update(second)).rejects.toThrow(ValidationError);
    expect((await repository.findById(map.Id.toString()))?.ImageUrl).toBe(
      IMAGE("first").url,
    );
  });
});

describe("PrismaMapRepository.listPageByCampaign", () => {
  const BASE = Date.parse("2026-01-01T00:00:00.000Z");

  async function drain(campaignId: string, limit: number): Promise<string[]> {
    const out: string[] = [];
    let afterId: string | undefined;
    for (let guard = 0; guard < 50; guard += 1) {
      const page = await repository.listPageByCampaign(campaignId, {
        afterId,
        limit,
      });
      out.push(...page.map((m) => m.Id.toString()));
      if (page.length < limit) {
        return out;
      }
      afterId = page[page.length - 1].Id.toString();
    }
    throw new Error("did not terminate");
  }

  it("does not drop the newest maps of a campaign with more than 500", async () => {
    const campaignId = await createCampaign();
    const ids = Array.from({ length: 520 }, () => randomUUID());
    await prisma.map.createMany({
      data: ids.map((id, i) => ({
        id,
        campaignId,
        name: `map-${i}`,
        createdAt: new Date(BASE + i * 1000),
      })),
    });

    const first = await repository.listPageByCampaign(campaignId, {
      limit: 500,
    });
    expect(first).toHaveLength(500);

    expect(await drain(campaignId, 500)).toEqual(ids);
  });

  it("rejects a cursor from another campaign", async () => {
    const campaignId = await createCampaign();
    const otherCampaignId = await createCampaign();
    const other = await prisma.map.create({
      data: { id: randomUUID(), campaignId: otherCampaignId, name: "x" },
    });

    await expect(
      repository.listPageByCampaign(campaignId, {
        afterId: other.id,
        limit: 10,
      }),
    ).rejects.toThrow(/cursor/i);
  });
});

describe("PrismaMapRepository — visibility", () => {
  it("lists only the levels asked for, and a rename keeps the visibility", async () => {
    const campaignId = await createCampaign();
    const hidden = GameMap.create({
      campaignId,
      name: "Undercroft",
      visibility: MapVisibility.STORYTELLER,
    });
    const shown = GameMap.create({ campaignId, name: "Overworld" });
    await repository.create(hidden);
    await repository.create(shown);

    const forPlayer = await repository.listPageByCampaign(campaignId, {
      limit: 1,
      visibilities: [MapVisibility.PUBLIC],
    });
    expect(forPlayer.map((m) => m.Name)).toEqual(["Overworld"]);
    expect(
      await repository.listPageByCampaign(campaignId, { limit: 10 }),
    ).toHaveLength(2);

    const stale = (await repository.findById(hidden.Id.toString()))!;
    const revealing = (await repository.findById(hidden.Id.toString()))!;
    revealing.changeVisibility(MapVisibility.PUBLIC);
    await repository.update(revealing);
    stale.rename("Lower Undercroft");
    await repository.update(stale);

    const found = await repository.findById(hidden.Id.toString());
    expect(found?.Name).toBe("Lower Undercroft");
    // Column-scoped writes: the stale rename doesn't re-hide the map.
    expect(found?.Visibility).toBe(MapVisibility.PUBLIC);
  });
});

describe("PrismaMapRepository.isImageUrlReferenced", () => {
  it("sees a url named by a map in any campaign or by a desktop background", async () => {
    const campaignId = await createCampaign();
    const otherCampaignId = await createCampaign();
    const url = `/uploads/${campaignId}/${randomUUID()}.png`;

    expect(await repository.isImageUrlReferenced(url)).toBe(false);

    // A scenario clone that copied the legacy url into another campaign.
    await prisma.map.create({
      data: {
        id: randomUUID(),
        campaignId: otherCampaignId,
        name: "Copied",
        imageUrl: url,
      },
    });
    expect(await repository.isImageUrlReferenced(url)).toBe(true);

    await prisma.map.deleteMany({ where: { imageUrl: url } });
    await prisma.campaignTheme.create({
      data: { campaignId, presetKey: "default", backgroundImageUrl: url },
    });
    expect(await repository.isImageUrlReferenced(url)).toBe(true);
  });
});
