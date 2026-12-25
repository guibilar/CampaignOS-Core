import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  MapVisibility,
  Marker,
  MarkerId,
  NotFoundError,
} from "@campaignos/domain";
import { prisma } from "@campaignos/database";
import { PrismaMarkerRepository } from "./PrismaMarkerRepository";

const repository = new PrismaMarkerRepository();
const createdCampaignIds: string[] = [];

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

describe("PrismaMarkerRepository", () => {
  it("a drag from a stale read keeps a concurrent description edit", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const marker = Marker.create({
      campaignId,
      mapId,
      name: "Old Mill",
      lat: 1,
      lng: 1,
    });
    await repository.create(marker);

    const dragging = (await repository.findById(marker.Id))!;
    const describing = (await repository.findById(marker.Id))!;
    describing.changeDescription("Burned down.");
    await repository.update(describing);
    dragging.moveTo(5, 6);
    await repository.update(dragging);

    const found = await repository.findById(marker.Id);
    expect(found?.Lat).toBe(5);
    expect(found?.Lng).toBe(6);
    expect(found?.Description).toBe("Burned down.");
  });

  it("an edit or delete after a delete is a NotFoundError, not a masked 500", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const marker = Marker.create({
      campaignId,
      mapId,
      name: "Old Mill",
      lat: 1,
      lng: 1,
    });
    await repository.create(marker);
    const stale = (await repository.findById(marker.Id))!;
    await repository.delete(marker.Id);

    stale.rename("New Mill");
    await expect(repository.update(stale)).rejects.toThrow(NotFoundError);
    await expect(repository.delete(marker.Id)).rejects.toThrow(NotFoundError);
  });

  it("creates a marker and finds it by id", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const marker = Marker.create({
      campaignId,
      mapId,
      name: "Old Mill",
      lat: 51.505,
      lng: -0.09,
    });

    await repository.create(marker);
    const found = await repository.findById(marker.Id);

    expect(found).not.toBeNull();
    expect(found?.Id.equals(marker.Id)).toBe(true);
    expect(found?.CampaignId).toBe(campaignId);
    expect(found?.MapId).toBe(mapId);
    expect(found?.Name).toBe("Old Mill");
  });

  it("returns null when the marker does not exist", async () => {
    const found = await repository.findById(MarkerId.create());

    expect(found).toBeNull();
  });

  it("lists markers for a map", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const first = Marker.create({
      campaignId,
      mapId,
      name: "Old Mill",
      lat: 1,
      lng: 1,
    });
    const second = Marker.create({
      campaignId,
      mapId,
      name: "Ambush site",
      lat: 2,
      lng: 2,
    });
    await repository.create(first);
    await repository.create(second);

    const markers = await repository.findPageByMap(mapId, { limit: 500 });

    expect(markers.map((m) => m.Id.toString()).sort()).toEqual(
      [first.Id.toString(), second.Id.toString()].sort(),
    );
  });

  it("does not list markers from a different map", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const otherMapId = await createMap(campaignId);
    const marker = Marker.create({
      campaignId,
      mapId: otherMapId,
      name: "Elsewhere",
      lat: 1,
      lng: 1,
    });
    await repository.create(marker);

    const markers = await repository.findPageByMap(mapId, { limit: 500 });

    expect(markers).toHaveLength(0);
  });

  it("updates a marker", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const marker = Marker.create({
      campaignId,
      mapId,
      name: "Old Mill",
      lat: 1,
      lng: 1,
    });
    await repository.create(marker);

    marker.rename("New Mill");
    marker.moveTo(5, 6);
    await repository.update(marker);

    const found = await repository.findById(marker.Id);
    expect(found?.Name).toBe("New Mill");
    expect(found?.Lat).toBe(5);
    expect(found?.Lng).toBe(6);
  });

  it("deletes a marker", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const marker = Marker.create({
      campaignId,
      mapId,
      name: "Old Mill",
      lat: 1,
      lng: 1,
    });
    await repository.create(marker);

    await repository.delete(marker.Id);

    const found = await repository.findById(marker.Id);
    expect(found).toBeNull();
  });

  it("cascades when the map is deleted", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const marker = Marker.create({
      campaignId,
      mapId,
      name: "Old Mill",
      lat: 1,
      lng: 1,
    });
    await repository.create(marker);

    await prisma.map.delete({ where: { id: mapId } });

    const found = await repository.findById(marker.Id);
    expect(found).toBeNull();
  });

  describe("entity link", () => {
    async function createEntity(campaignId: string): Promise<string> {
      const entity = await prisma.entity.create({
        data: {
          id: randomUUID(),
          campaignId,
          type: "location",
          category: "LOCATION",
          name: `Riverwood ${randomUUID()}`,
        },
      });
      return entity.id;
    }

    it("round-trips the entity link", async () => {
      const campaignId = await createCampaign();
      const mapId = await createMap(campaignId);
      const entityId = await createEntity(campaignId);
      const marker = Marker.create({
        campaignId,
        mapId,
        name: "Old Mill",
        lat: 1,
        lng: 2,
        entityId,
      });

      await repository.create(marker);
      const found = await repository.findById(marker.Id);

      expect(found?.EntityId).toBe(entityId);
    });

    it("clears the link but keeps the marker when the entity is deleted", async () => {
      const campaignId = await createCampaign();
      const mapId = await createMap(campaignId);
      const entityId = await createEntity(campaignId);
      const marker = Marker.create({
        campaignId,
        mapId,
        name: "Old Mill",
        lat: 1,
        lng: 2,
        entityId,
      });
      await repository.create(marker);

      await prisma.entity.delete({ where: { id: entityId } });

      // ON DELETE SET NULL, not CASCADE — the annotation outlives the entity
      // it pointed at. This is the whole reason the FK differs from the
      // campaign relation, and only a real database proves it.
      const found = await repository.findById(marker.Id);
      expect(found).not.toBeNull();
      expect(found?.EntityId).toBeNull();
    });
  });
});

describe("PrismaMarkerRepository.findPageByMap", () => {
  const BASE = Date.parse("2026-01-01T00:00:00.000Z");

  async function seed(mapId: string, campaignId: string, count: number) {
    const ids = Array.from({ length: count }, () => randomUUID());
    await prisma.marker.createMany({
      data: ids.map((id, i) => ({
        id,
        campaignId,
        mapId,
        name: `pin-${i}`,
        lat: 1,
        lng: 1,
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
      out.push(...page.map((m) => m.Id.toString()));
      if (page.length < limit) {
        return out;
      }
      afterId = page[page.length - 1].Id.toString();
    }
    throw new Error("did not terminate");
  }

  it("does not drop the newest pins of a map with more than 500", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const ids = await seed(mapId, campaignId, 620);

    const first = await repository.findPageByMap(mapId, { limit: 500 });
    expect(first).toHaveLength(500);

    expect(await drain(mapId, 500)).toEqual(ids);
  });

  it("pages stably across pins sharing one createdAt", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    await prisma.marker.createMany({
      data: Array.from({ length: 25 }, (_, i) => ({
        id: randomUUID(),
        campaignId,
        mapId,
        name: `tie-${i}`,
        lat: 1,
        lng: 1,
        createdAt: new Date(BASE),
      })),
    });

    const got = await drain(mapId, 7);

    expect(got).toHaveLength(25);
    expect(new Set(got).size).toBe(25);
  });

  // The last row of a page deleted before the next page is read: that page
  // no longer exists, which is NOT_FOUND (the Maps window re-reads from the
  // top) rather than a validation error it shows as "Couldn't load the map".
  it("answers NOT_FOUND when the cursor row was deleted mid-read", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const ids = await seed(mapId, campaignId, 3);
    await prisma.marker.delete({ where: { id: ids[1] } });

    await expect(
      repository.findPageByMap(mapId, { afterId: ids[1], limit: 10 }),
    ).rejects.toThrow(NotFoundError);
  });

  it("rejects a cursor from another map", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const otherMapId = await createMap(campaignId);
    const [otherPin] = await seed(otherMapId, campaignId, 1);

    await expect(
      repository.findPageByMap(mapId, { afterId: otherPin, limit: 10 }),
    ).rejects.toThrow(NotFoundError);
  });
});

describe("PrismaMarkerRepository — visibility", () => {
  it("defaults to PUBLIC at the column and round-trips STORYTELLER", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    // Inserted without a visibility, as every row predating the column was.
    const raw = await prisma.marker.create({
      data: {
        id: randomUUID(),
        campaignId,
        mapId,
        name: "Legacy pin",
        lat: 0,
        lng: 0,
      },
    });
    expect(raw.visibility).toBe("PUBLIC");

    const hidden = Marker.create({
      campaignId,
      mapId,
      name: "Cache",
      lat: 1,
      lng: 1,
      visibility: MapVisibility.STORYTELLER,
    });
    await repository.create(hidden);
    const found = await repository.findById(hidden.Id);
    expect(found?.Visibility).toBe(MapVisibility.STORYTELLER);

    found!.changeVisibility(MapVisibility.PUBLIC);
    await repository.update(found!);
    expect((await repository.findById(hidden.Id))?.Visibility).toBe(
      MapVisibility.PUBLIC,
    );
  });

  it("filters a page in the query, and refuses a hidden row as a cursor", async () => {
    const campaignId = await createCampaign();
    const mapId = await createMap(campaignId);
    const shown = Marker.create({
      campaignId,
      mapId,
      name: "A",
      lat: 0,
      lng: 0,
    });
    const hidden = Marker.create({
      campaignId,
      mapId,
      name: "B",
      lat: 0,
      lng: 0,
      visibility: MapVisibility.STORYTELLER,
    });
    await repository.create(hidden);
    await repository.create(shown);

    const playerPage = await repository.findPageByMap(mapId, {
      limit: 1,
      visibilities: [MapVisibility.PUBLIC],
    });
    // limit 1 with the hidden row created first: filtering after the take
    // would have returned nothing.
    expect(playerPage.map((m) => m.Name)).toEqual(["A"]);
    const everything = await repository.findPageByMap(mapId, { limit: 10 });
    expect(everything).toHaveLength(2);

    await expect(
      repository.findPageByMap(mapId, {
        limit: 10,
        afterId: hidden.Id.toString(),
        visibilities: [MapVisibility.PUBLIC],
      }),
    ).rejects.toThrow(NotFoundError);
  });

  it("hides an entity's pins on a hidden map from Map Appearances", async () => {
    const campaignId = await createCampaign();
    const publicMap = await createMap(campaignId);
    const hiddenMap = (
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
        name: `Inn ${randomUUID()}`,
        type: "Inn",
        category: "LOCATION",
      },
    });
    const onPublic = Marker.create({
      campaignId,
      mapId: publicMap,
      name: "Front door",
      lat: 0,
      lng: 0,
      entityId: entity.id,
    });
    const onHidden = Marker.create({
      campaignId,
      mapId: hiddenMap,
      name: "Cellar",
      lat: 0,
      lng: 0,
      entityId: entity.id,
    });
    const hiddenPin = Marker.create({
      campaignId,
      mapId: publicMap,
      name: "Back door",
      lat: 0,
      lng: 0,
      entityId: entity.id,
      visibility: MapVisibility.STORYTELLER,
    });
    for (const marker of [onPublic, onHidden, hiddenPin]) {
      await repository.create(marker);
    }

    const forPlayer = await repository.findByEntity(entity.id, [
      MapVisibility.PUBLIC,
    ]);
    expect(forPlayer.map((m) => m.Name)).toEqual(["Front door"]);
    expect(await repository.findByEntity(entity.id)).toHaveLength(3);
  });
});

it("creating on a map deleted meanwhile is a NotFoundError, not a masked 500", async () => {
  const campaignId = await createCampaign();
  const marker = Marker.create({
    campaignId,
    mapId: randomUUID(),
    name: "Old Mill",
    lat: 1,
    lng: 1,
  });

  await expect(repository.create(marker)).rejects.toThrow("Map not found.");
});
