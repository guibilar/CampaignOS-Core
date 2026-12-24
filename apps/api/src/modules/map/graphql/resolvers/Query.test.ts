import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  GameMap,
  Marker,
  NotFoundError,
  Territory,
  User,
} from "@campaignos/domain";
import { Query } from "./Query";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { MarkerService } from "../../application/MarkerService";
import type { TerritoryService } from "../../application/TerritoryService";
import type { MapService } from "../../application/MapService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

function makeMarkerService(): MarkerService {
  return {
    createMarker: vi.fn(),
    updateMarker: vi.fn(),
    deleteMarker: vi.fn(),
    getMarker: vi.fn(),
    listMarkers: vi.fn(),
    assertMarkerViewable: vi.fn(),
  } as unknown as MarkerService;
}

function makeTerritoryService(): TerritoryService {
  return {
    createTerritory: vi.fn(),
    updateTerritory: vi.fn(),
    deleteTerritory: vi.fn(),
    getTerritory: vi.fn(),
    listTerritories: vi.fn(),
    assertTerritoryViewable: vi.fn(),
  } as unknown as TerritoryService;
}

function makeMapService(): MapService {
  return {
    listMaps: vi.fn(),
    getMap: vi.fn(),
    assertMapViewable: vi.fn(),
    createMap: vi.fn(),
    renameMap: vi.fn(),
    deleteMap: vi.fn(),
    uploadImage: vi.fn(),
    removeImage: vi.fn(),
  } as unknown as MapService;
}

function makeCampaignMemberService(): CampaignMemberService {
  return { getMembership: vi.fn() } as unknown as CampaignMemberService;
}

function makeContext(
  markerService: MarkerService,
  territoryService: TerritoryService,
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
  mapService: MapService = makeMapService(),
): GraphQLContext {
  return {
    markerService,
    territoryService,
    mapService,
    campaignMemberService,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
    currentUser,
  } as GraphQLContext;
}

const loggedOutUser = null;
const authenticatedUser = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});

const membership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "PLAYER",
});

describe("map Query.marker", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const marker = Marker.create({
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Old Mill",
      lat: 1,
      lng: 1,
    });
    vi.mocked(markerService.getMarker).mockResolvedValue(marker);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      loggedOutUser,
    );

    await expect(
      Query.marker(undefined, { id: "marker-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    // Checked before the lookup, so a logged-out caller can't tell an
    // existing id (UNAUTHENTICATED) from a missing one (NOT_FOUND).
    expect(markerService.getMarker).not.toHaveBeenCalled();
  });

  it("answers UNAUTHENTICATED, not NOT_FOUND, for a missing id when logged out", async () => {
    const markerService = makeMarkerService();
    vi.mocked(markerService.getMarker).mockRejectedValue(
      new NotFoundError("Marker not found."),
    );
    const context = makeContext(
      markerService,
      makeTerritoryService(),
      makeCampaignMemberService(),
      loggedOutUser,
    );

    await expect(
      Query.marker(undefined, { id: "missing" }, context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
  });

  it("rejects with FORBIDDEN when not a member of the marker's campaign", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const marker = Marker.create({
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Old Mill",
      lat: 1,
      lng: 1,
    });
    vi.mocked(markerService.getMarker).mockResolvedValue(marker);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.marker(undefined, { id: "marker-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("returns the marker when the user is a campaign member", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const marker = Marker.create({
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Old Mill",
      lat: 1,
      lng: 1,
    });
    vi.mocked(markerService.getMarker).mockResolvedValue(marker);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.marker(undefined, { id: "marker-1" }, context);

    expect(markerService.getMarker).toHaveBeenCalledWith("marker-1");
    expect(result).toBe(marker);
  });

  it("translates domain errors into GraphQL errors", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(markerService.getMarker).mockRejectedValue(
      new NotFoundError("Marker not found"),
    );
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.marker(undefined, { id: "missing" }, context),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });
});

describe("map Query.markers", () => {
  it("rejects with FORBIDDEN when not a campaign member", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.markers(
        undefined,
        { campaignId: "campaign-1", mapId: "map-1" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(markerService.listMarkers).not.toHaveBeenCalled();
  });

  it("delegates to the service", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const markers = [
      Marker.create({
        campaignId: "campaign-1",
        mapId: "map-1",
        name: "Old Mill",
        lat: 1,
        lng: 1,
      }),
    ];
    vi.mocked(markerService.listMarkers).mockResolvedValue(markers);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.markers(
      undefined,
      { campaignId: "campaign-1", mapId: "map-1" },
      context,
    );

    // Both arguments, not just the map: the campaign is what scopes the
    // read, and dropping it is exactly the cross-campaign leak this asserts
    // against.
    expect(markerService.listMarkers).toHaveBeenCalledWith(
      "campaign-1",
      "map-1",
      { limit: 500, afterId: undefined },
      "PLAYER",
    );
    expect(result).toBe(markers);
  });

  it("passes first/after through and clamps the page size to the hard bound", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    vi.mocked(markerService.listMarkers).mockResolvedValue([]);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );

    await Query.markers(
      undefined,
      { campaignId: "campaign-1", mapId: "map-1", first: 20, after: "m-9" },
      context,
    );
    await Query.markers(
      undefined,
      { campaignId: "campaign-1", mapId: "map-1", first: 100000 },
      context,
    );

    expect(markerService.listMarkers).toHaveBeenNthCalledWith(
      1,
      "campaign-1",
      "map-1",
      { limit: 20, afterId: "m-9" },
      "PLAYER",
    );
    expect(markerService.listMarkers).toHaveBeenNthCalledWith(
      2,
      "campaign-1",
      "map-1",
      { limit: 500, afterId: undefined },
      "PLAYER",
    );
  });
});

const territoryGeometry = {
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

describe("map Query.territory", () => {
  it("rejects with FORBIDDEN when not a member of the territory's campaign", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const territory = Territory.create({
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Thornwood",
      type: "region",
      geometry: territoryGeometry,
    });
    vi.mocked(territoryService.getTerritory).mockResolvedValue(territory);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.territory(undefined, { id: "territory-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("returns the territory when the user is a campaign member", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const territory = Territory.create({
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Thornwood",
      type: "region",
      geometry: territoryGeometry,
    });
    vi.mocked(territoryService.getTerritory).mockResolvedValue(territory);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.territory(
      undefined,
      { id: "territory-1" },
      context,
    );

    expect(territoryService.getTerritory).toHaveBeenCalledWith("territory-1");
    expect(result).toBe(territory);
  });
});

describe("map Query.territories", () => {
  it("delegates to the service", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const territories = [
      Territory.create({
        campaignId: "campaign-1",
        mapId: "map-1",
        name: "Thornwood",
        type: "region",
        geometry: territoryGeometry,
      }),
    ];
    vi.mocked(territoryService.listTerritories).mockResolvedValue(territories);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Query.territories(
      undefined,
      { campaignId: "campaign-1", mapId: "map-1" },
      context,
    );

    // Both arguments — see the equivalent assertion in Query.markers above.
    expect(territoryService.listTerritories).toHaveBeenCalledWith(
      "campaign-1",
      "map-1",
      { limit: 500, afterId: undefined },
      "PLAYER",
    );
    expect(result).toBe(territories);
  });
});

describe("map Query.maps", () => {
  it("rejects with FORBIDDEN when not a campaign member", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
    );

    await expect(
      Query.maps(undefined, { campaignId: "campaign-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(mapService.listMaps).not.toHaveBeenCalled();
  });

  it("delegates to the service", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const maps = [
      GameMap.create({ campaignId: "campaign-1", name: "Main Map" }),
    ];
    vi.mocked(mapService.listMaps).mockResolvedValue(maps);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
    );

    const result = await Query.maps(
      undefined,
      { campaignId: "campaign-1" },
      context,
    );

    expect(mapService.listMaps).toHaveBeenCalledWith(
      "campaign-1",
      { limit: 500, afterId: undefined },
      "PLAYER",
    );
    expect(result).toBe(maps);
  });
});

describe("map Query.map", () => {
  it("rejects with FORBIDDEN when not a member of the map's campaign", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    const map = GameMap.create({ campaignId: "campaign-1", name: "Main Map" });
    vi.mocked(mapService.getMap).mockResolvedValue(map);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(null);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
    );

    await expect(
      Query.map(undefined, { id: "map-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("returns the map when the user is a campaign member", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    const map = GameMap.create({ campaignId: "campaign-1", name: "Main Map" });
    vi.mocked(mapService.getMap).mockResolvedValue(map);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
    );

    const result = await Query.map(undefined, { id: "map-1" }, context);

    expect(mapService.getMap).toHaveBeenCalledWith("map-1");
    expect(result).toBe(map);
  });
});

describe("map Query — hidden records", () => {
  it("answers NOT_FOUND when the viewer can't see the marker", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const marker = Marker.create({
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Cache",
      lat: 0,
      lng: 0,
    });
    vi.mocked(markerService.getMarker).mockResolvedValue(marker);
    vi.mocked(markerService.assertMarkerViewable).mockRejectedValue(
      new NotFoundError("Marker not found."),
    );
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Query.marker(undefined, { id: marker.Id.toString() }, context),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
    expect(markerService.assertMarkerViewable).toHaveBeenCalledWith(
      marker,
      "PLAYER",
    );
  });

  it("answers NOT_FOUND when the viewer can't see the map", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      membership,
    );
    const map = GameMap.create({
      campaignId: "campaign-1",
      name: "Undercroft",
    });
    vi.mocked(mapService.getMap).mockResolvedValue(map);
    vi.mocked(mapService.assertMapViewable).mockImplementation(() => {
      throw new NotFoundError("Map not found.");
    });
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
    );

    await expect(
      Query.map(undefined, { id: map.Id.toString() }, context),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });
});
