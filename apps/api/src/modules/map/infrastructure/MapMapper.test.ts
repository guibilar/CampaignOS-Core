import { describe, expect, it } from "vitest";
import { GameMap } from "@campaignos/domain";
import type { Map as PrismaMap } from "@campaignos/database";
import { MapMapper } from "./MapMapper";

describe("MapMapper", () => {
  it("maps a persistence record with no image to a domain map", () => {
    const record: PrismaMap = {
      id: "11111111-1111-1111-1111-111111111111",
      campaignId: "22222222-2222-2222-2222-222222222222",
      name: "Overworld",
      imageUrl: null,
      imageFileName: null,
      imageMimeType: null,
      imageSizeBytes: null,
      imageWidth: null,
      imageHeight: null,
      visibility: "STORYTELLER",
      createdAt: new Date("2024-01-01T00:00:00Z"),
      updatedAt: new Date("2024-02-01T00:00:00Z"),
    };

    const map = MapMapper.toDomain(record);

    expect(map.Visibility).toBe("STORYTELLER");

    expect(map.Id.toString()).toBe(record.id);
    expect(map.CampaignId).toBe(record.campaignId);
    expect(map.Name).toBe(record.name);
    expect(map.ImageUrl).toBeNull();
    expect(map.CreatedAt).toEqual(record.createdAt);
    expect(map.UpdatedAt).toEqual(record.updatedAt);
  });

  it("maps a persistence record with an image to a domain map", () => {
    const record: PrismaMap = {
      id: "11111111-1111-1111-1111-111111111111",
      campaignId: "22222222-2222-2222-2222-222222222222",
      name: "Dungeon Level 2",
      imageUrl: "/uploads/map-1/abc.png",
      imageFileName: "dungeon.png",
      imageMimeType: "image/png",
      imageSizeBytes: 12345,
      imageWidth: 2000,
      imageHeight: 1500,
      visibility: "STORYTELLER",
      createdAt: new Date("2024-01-01T00:00:00Z"),
      updatedAt: new Date("2024-02-01T00:00:00Z"),
    };

    const map = MapMapper.toDomain(record);

    expect(map.ImageUrl).toBe(record.imageUrl);
    expect(map.ImageFileName).toBe(record.imageFileName);
    expect(map.ImageMimeType).toBe(record.imageMimeType);
    expect(map.ImageSizeBytes).toBe(record.imageSizeBytes);
    expect(map.ImageWidth).toBe(record.imageWidth);
    expect(map.ImageHeight).toBe(record.imageHeight);
  });

  it("maps a domain map to a persistence shape", () => {
    const map = GameMap.create({
      campaignId: "22222222-2222-2222-2222-222222222222",
      name: "Overworld",
    });

    const record = MapMapper.toPersistence(map);

    expect(record).toEqual({
      id: map.Id.toString(),
      campaignId: map.CampaignId,
      name: map.Name,
      imageUrl: null,
      imageFileName: null,
      imageMimeType: null,
      imageSizeBytes: null,
      imageWidth: null,
      imageHeight: null,
      visibility: "PUBLIC",
      createdAt: map.CreatedAt,
      updatedAt: map.UpdatedAt,
    });
  });
});
