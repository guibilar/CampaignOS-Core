import { describe, expect, it } from "vitest";
import { GameMap } from "./GameMap";
import { GameMapId } from "./GameMapId";
import { Marker } from "./Marker";
import { MarkerId } from "./MarkerId";
import { Territory } from "./Territory";
import { TerritoryId } from "./TerritoryId";
import { MapVisibility, normalizeMapVisibility } from "./MapVisibility";

const square = {
  type: "Polygon",
  coordinates: [
    [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
  ],
};

describe("map visibility", () => {
  it("defaults every new map, marker and territory to PUBLIC", () => {
    expect(GameMap.create({ campaignId: "c", name: "World" }).Visibility).toBe(
      MapVisibility.PUBLIC,
    );
    expect(
      Marker.create({
        campaignId: "c",
        mapId: "m",
        name: "Mill",
        lat: 1,
        lng: 2,
      }).Visibility,
    ).toBe(MapVisibility.PUBLIC);
    expect(
      Territory.create({
        campaignId: "c",
        mapId: "m",
        name: "Vale",
        type: "region",
        geometry: square,
      }).Visibility,
    ).toBe(MapVisibility.PUBLIC);
  });

  it("accepts an explicit visibility on create and changes it later", () => {
    const map = GameMap.create({
      campaignId: "c",
      name: "Undercroft",
      visibility: MapVisibility.STORYTELLER,
    });
    expect(map.Visibility).toBe(MapVisibility.STORYTELLER);
    map.changeVisibility(MapVisibility.PUBLIC);
    expect(map.Visibility).toBe(MapVisibility.PUBLIC);

    const marker = Marker.create({
      campaignId: "c",
      mapId: "m",
      name: "Cache",
      lat: 0,
      lng: 0,
      visibility: MapVisibility.STORYTELLER,
    });
    expect(marker.Visibility).toBe(MapVisibility.STORYTELLER);
    marker.changeVisibility(MapVisibility.PUBLIC);
    expect(marker.Visibility).toBe(MapVisibility.PUBLIC);
  });

  it("reads an unknown stored value as STORYTELLER instead of throwing", () => {
    expect(normalizeMapVisibility("SOMETHING_NEW")).toBe(
      MapVisibility.STORYTELLER,
    );
    const now = new Date();
    const map = GameMap.rehydrate({
      id: GameMapId.create(),
      campaignId: "c",
      name: "World",
      imageUrl: null,
      imageFileName: null,
      imageMimeType: null,
      imageSizeBytes: null,
      imageWidth: null,
      imageHeight: null,
      visibility: "bogus",
      createdAt: now,
      updatedAt: now,
    });
    expect(map.Visibility).toBe(MapVisibility.STORYTELLER);
    const marker = Marker.rehydrate({
      id: MarkerId.create(),
      campaignId: "c",
      mapId: "m",
      name: "Mill",
      lat: 0,
      lng: 0,
      description: null,
      entityId: null,
      visibility: "bogus",
      createdAt: now,
      updatedAt: now,
    });
    expect(marker.Visibility).toBe(MapVisibility.STORYTELLER);
    const territory = Territory.rehydrate({
      id: TerritoryId.create(),
      campaignId: "c",
      mapId: "m",
      name: "Vale",
      type: "region",
      geometry: square,
      description: null,
      entityId: null,
      visibility: "PUBLIC",
      createdAt: now,
      updatedAt: now,
    });
    expect(territory.Visibility).toBe(MapVisibility.PUBLIC);
  });
});
