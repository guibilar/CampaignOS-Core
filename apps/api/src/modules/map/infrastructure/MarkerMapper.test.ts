import { describe, expect, it } from "vitest";
import { Marker } from "@campaignos/domain";
import type { Marker as PrismaMarker } from "@campaignos/database";
import { MarkerMapper } from "./MarkerMapper";

describe("MarkerMapper", () => {
  it("maps a persistence record to a domain marker", () => {
    const record: PrismaMarker = {
      id: "11111111-1111-1111-1111-111111111111",
      campaignId: "22222222-2222-2222-2222-222222222222",
      mapId: "33333333-3333-3333-3333-333333333333",
      entityId: null,
      name: "Old Mill",
      lat: 51.505,
      lng: -0.09,
      description: "Abandoned mill on the river.",
      visibility: "STORYTELLER",
      createdAt: new Date("2024-01-01T00:00:00Z"),
      updatedAt: new Date("2024-02-01T00:00:00Z"),
    };

    const marker = MarkerMapper.toDomain(record);

    expect(marker.Visibility).toBe("STORYTELLER");

    expect(marker.Id.toString()).toBe(record.id);
    expect(marker.CampaignId).toBe(record.campaignId);
    expect(marker.MapId).toBe(record.mapId);
    expect(marker.Name).toBe(record.name);
    expect(marker.Lat).toBe(record.lat);
    expect(marker.Lng).toBe(record.lng);
    expect(marker.Description).toBe(record.description);
    expect(marker.CreatedAt).toEqual(record.createdAt);
    expect(marker.UpdatedAt).toEqual(record.updatedAt);
  });

  it("maps a domain marker to a persistence shape", () => {
    const marker = Marker.create({
      campaignId: "22222222-2222-2222-2222-222222222222",
      mapId: "33333333-3333-3333-3333-333333333333",
      name: "Old Mill",
      lat: 51.505,
      lng: -0.09,
      description: "Abandoned mill on the river.",
    });

    const record = MarkerMapper.toPersistence(marker);

    expect(record).toEqual({
      id: marker.Id.toString(),
      campaignId: marker.CampaignId,
      mapId: marker.MapId,
      name: marker.Name,
      lat: marker.Lat,
      lng: marker.Lng,
      description: marker.Description,
      entityId: null,
      visibility: "PUBLIC",
      createdAt: marker.CreatedAt,
      updatedAt: marker.UpdatedAt,
    });
  });
});
