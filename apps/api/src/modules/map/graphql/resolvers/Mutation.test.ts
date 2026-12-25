import { LocalImageStore } from "../../../entities/infrastructure/LocalImageStore";
import { describe, expect, it, vi } from "vitest";
import { createPubSub } from "graphql-yoga";
import {
  CampaignMember,
  GameMap,
  MapVisibility,
  Marker,
  NotFoundError,
  Territory,
  User,
  UserId,
} from "@campaignos/domain";

const imageSizeMock = vi.fn();
vi.mock("image-size", () => ({
  imageSize: (...a: unknown[]) => imageSizeMock(...a),
}));

const { Mutation } = await import("./Mutation");
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { PubSubChannels } from "../../../../graphql/pubsub";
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
  } as unknown as MarkerService;
}

function makeTerritoryService(): TerritoryService {
  return {
    createTerritory: vi.fn(),
    updateTerritory: vi.fn(),
    deleteTerritory: vi.fn(),
    getTerritory: vi.fn(),
    listTerritories: vi.fn(),
  } as unknown as TerritoryService;
}

const defaultMap = GameMap.create({
  campaignId: "campaign-1",
  name: "Main Map",
});

function makeMapService(): MapService {
  return {
    listMaps: vi.fn(),
    getMap: vi.fn().mockResolvedValue(defaultMap),
    createMap: vi.fn(),
    renameMap: vi.fn(),
    setMapVisibility: vi.fn(),
    deleteMap: vi.fn(),
    uploadImage: vi.fn(),
    removeImage: vi.fn(),
  } as unknown as MapService;
}

function makeCampaignMemberService(): CampaignMemberService {
  return {
    getMembership: vi.fn(),
    listMembers: vi.fn(),
  } as unknown as CampaignMemberService;
}

function makeImageStorage() {
  return {
    save: vi.fn(),
    delete: vi.fn(),
    saveAndCommit: LocalImageStore.prototype.saveAndCommit,
  };
}

function makeContext(
  markerService: MarkerService,
  territoryService: TerritoryService,
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
  mapService: MapService = makeMapService(),
  imageStorage: ReturnType<typeof makeImageStorage> = makeImageStorage(),
): GraphQLContext {
  return {
    // Always-allow limiter: throttling has its own tests
    // (graphql/rateLimitGuard.test.ts, graphql/rateLimit.test.ts).
    clientIp: "127.0.0.1",
    rateLimiter: {
      consume: vi.fn().mockResolvedValue({ allowed: true, retryAfterMs: 0 }),
    },
    markerService,
    territoryService,
    mapService,
    imageStorage,
    campaignMemberService,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
    currentUser,
  } as GraphQLContext;
}

function makeFile({
  name = "map.png",
  type = "image/png",
  size = 1000,
  arrayBuffer = new ArrayBuffer(4),
} = {}): File {
  return {
    name,
    type,
    size,
    arrayBuffer: async () => arrayBuffer,
  } as unknown as File;
}

const loggedOutUser = null;
const authenticatedUser = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});

const writerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "STORYTELLER",
});

const playerMembership = CampaignMember.create({
  campaignId: "campaign-1",
  userId: authenticatedUser.Id,
  role: "PLAYER",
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

describe("map Mutation.createMarker", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      loggedOutUser,
    );
    const input = {
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Old Mill",
      lat: 1,
      lng: 1,
    };

    await expect(
      Mutation.createMarker(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    expect(markerService.createMarker).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when the member's role cannot write", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Old Mill",
      lat: 1,
      lng: 1,
    };

    await expect(
      Mutation.createMarker(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(markerService.createMarker).not.toHaveBeenCalled();
  });

  it("delegates to markerService for a campaign writer", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    const marker = Marker.create({
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Old Mill",
      lat: 1,
      lng: 1,
    });
    vi.mocked(markerService.createMarker).mockResolvedValue(marker);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Old Mill",
      lat: 1,
      lng: 1,
    };

    const result = await Mutation.createMarker(undefined, { input }, context);

    expect(markerService.createMarker).toHaveBeenCalledWith(input);
    expect(result).toBe(marker);
  });
});

describe("map Mutation.updateMarker", () => {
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
      Mutation.updateMarker(
        undefined,
        { input: { id: "marker-1", name: "New Mill" } },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(markerService.updateMarker).not.toHaveBeenCalled();
  });

  it("delegates to markerService for a campaign writer", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const existing = Marker.create({
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Old Mill",
      lat: 1,
      lng: 1,
    });
    vi.mocked(markerService.getMarker).mockResolvedValue(existing);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    const updated = Marker.create({
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "New Mill",
      lat: 1,
      lng: 1,
    });
    vi.mocked(markerService.updateMarker).mockResolvedValue(updated);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );
    const input = { id: "marker-1", name: "New Mill" };

    const result = await Mutation.updateMarker(undefined, { input }, context);

    expect(markerService.updateMarker).toHaveBeenCalledWith(input);
    expect(result).toBe(updated);
  });
});

describe("map Mutation.deleteMarker", () => {
  it("delegates to markerService and returns true for a campaign writer", async () => {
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
      writerMembership,
    );
    vi.mocked(markerService.deleteMarker).mockResolvedValue(undefined);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.deleteMarker(
      undefined,
      { id: "marker-1" },
      context,
    );

    expect(markerService.deleteMarker).toHaveBeenCalledWith("marker-1");
    expect(result).toBe(true);
  });
});

describe("map Mutation.createTerritory", () => {
  it("rejects with FORBIDDEN when the member's role cannot write", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Thornwood",
      type: "region",
      geometry: JSON.stringify(territoryGeometry),
    };

    await expect(
      Mutation.createTerritory(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(territoryService.createTerritory).not.toHaveBeenCalled();
  });

  it("rejects malformed geometry JSON with BAD_USER_INPUT", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Thornwood",
      type: "region",
      geometry: "{not-json",
    };

    await expect(
      Mutation.createTerritory(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
    expect(territoryService.createTerritory).not.toHaveBeenCalled();
  });

  it("rejects an oversize raw geometry string before parsing it", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );
    // Valid JSON, deliberately over the 50k cap: if the raw-length gate were
    // missing this would parse cleanly and delegate to the service, so a
    // rejection here proves the size check ran before JSON.parse.
    const oversizeGeometry = JSON.stringify({
      type: "Polygon",
      coordinates: Array.from({ length: 20_000 }, (_, i) => [i, i]),
    });
    expect(oversizeGeometry.length).toBeGreaterThan(50_000);
    const input = {
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Thornwood",
      type: "region",
      geometry: oversizeGeometry,
    };

    await expect(
      Mutation.createTerritory(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
    expect(territoryService.createTerritory).not.toHaveBeenCalled();
  });

  it("parses geometry JSON and delegates to territoryService", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    const territory = Territory.create({
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Thornwood",
      type: "region",
      geometry: territoryGeometry,
    });
    vi.mocked(territoryService.createTerritory).mockResolvedValue(territory);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );
    const input = {
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Thornwood",
      type: "region",
      geometry: JSON.stringify(territoryGeometry),
    };

    const result = await Mutation.createTerritory(
      undefined,
      { input },
      context,
    );

    expect(territoryService.createTerritory).toHaveBeenCalledWith({
      ...input,
      geometry: territoryGeometry,
    });
    expect(result).toBe(territory);
  });
});

describe("map Mutation.updateTerritory", () => {
  it("delegates to territoryService for a campaign writer, parsing geometry when provided", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const existing = Territory.create({
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Thornwood",
      type: "region",
      geometry: territoryGeometry,
    });
    vi.mocked(territoryService.getTerritory).mockResolvedValue(existing);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    const updated = Territory.create({
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Blackwood",
      type: "district",
      geometry: territoryGeometry,
    });
    vi.mocked(territoryService.updateTerritory).mockResolvedValue(updated);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );
    const input = { id: "territory-1", name: "Blackwood", type: "district" };

    const result = await Mutation.updateTerritory(
      undefined,
      { input },
      context,
    );

    expect(territoryService.updateTerritory).toHaveBeenCalledWith({
      ...input,
      geometry: undefined,
    });
    expect(result).toBe(updated);
  });
});

describe("map Mutation.deleteTerritory", () => {
  it("delegates to territoryService and returns true for a campaign writer", async () => {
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
      writerMembership,
    );
    vi.mocked(territoryService.deleteTerritory).mockResolvedValue(undefined);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.deleteTerritory(
      undefined,
      { id: "territory-1" },
      context,
    );

    expect(territoryService.deleteTerritory).toHaveBeenCalledWith(
      "territory-1",
    );
    expect(result).toBe(true);
  });
});

describe("map Mutation.createMap", () => {
  it("rejects with FORBIDDEN when the member's role cannot write", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
    );

    await expect(
      Mutation.createMap(
        undefined,
        { campaignId: "campaign-1", name: "Overworld" },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(mapService.createMap).not.toHaveBeenCalled();
  });

  it("delegates to mapService for a campaign writer", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    vi.mocked(mapService.createMap).mockResolvedValue(defaultMap);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
    );

    const result = await Mutation.createMap(
      undefined,
      { campaignId: "campaign-1", name: "Overworld" },
      context,
    );

    expect(mapService.createMap).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      name: "Overworld",
    });
    expect(result).toBe(defaultMap);
  });
});

describe("map Mutation.renameMap", () => {
  it("delegates to mapService for a campaign writer", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    vi.mocked(mapService.renameMap).mockResolvedValue(defaultMap);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
    );

    const result = await Mutation.renameMap(
      undefined,
      { id: "map-1", name: "Dungeon" },
      context,
    );

    expect(mapService.renameMap).toHaveBeenCalledWith("map-1", "Dungeon");
    expect(result).toBe(defaultMap);
  });
});

describe("map Mutation.setMapVisibility", () => {
  it("delegates to mapService for a campaign writer", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    vi.mocked(mapService.setMapVisibility).mockResolvedValue(defaultMap);
    const context = makeContext(
      makeMarkerService(),
      makeTerritoryService(),
      campaignMemberService,
      authenticatedUser,
      mapService,
    );

    const result = await Mutation.setMapVisibility(
      undefined,
      { id: "map-1", visibility: MapVisibility.STORYTELLER },
      context,
    );

    expect(mapService.setMapVisibility).toHaveBeenCalledWith(
      "map-1",
      MapVisibility.STORYTELLER,
    );
    expect(result).toBe(defaultMap);
  });

  it("rejects with FORBIDDEN for a member who can't write", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      CampaignMember.create({
        campaignId: "campaign-1",
        userId: authenticatedUser.Id,
        role: "PLAYER",
      }),
    );
    const context = makeContext(
      makeMarkerService(),
      makeTerritoryService(),
      campaignMemberService,
      authenticatedUser,
      mapService,
    );

    await expect(
      Mutation.setMapVisibility(
        undefined,
        { id: "map-1", visibility: MapVisibility.PUBLIC },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(mapService.setMapVisibility).not.toHaveBeenCalled();
  });
});

describe("map Mutation.deleteMap", () => {
  it("rejects with FORBIDDEN when the member's role cannot write", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
    );

    await expect(
      Mutation.deleteMap(undefined, { id: "map-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(mapService.deleteMap).not.toHaveBeenCalled();
  });

  it("delegates to mapService and returns true for a campaign writer", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    vi.mocked(mapService.deleteMap).mockResolvedValue(undefined);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
    );

    const result = await Mutation.deleteMap(
      undefined,
      { id: "map-1" },
      context,
    );

    expect(mapService.deleteMap).toHaveBeenCalledWith("map-1");
    expect(result).toBe(true);
  });
});

describe("map Mutation.uploadMapImage", () => {
  it("rejects with FORBIDDEN when the member's role cannot write", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
    );

    await expect(
      Mutation.uploadMapImage(
        undefined,
        { mapId: "map-1", file: makeFile() },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(mapService.uploadImage).not.toHaveBeenCalled();
  });

  it("rejects with BAD_USER_INPUT when the image's dimensions can't be read", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    imageSizeMock.mockImplementation(() => {
      throw new Error("unsupported format");
    });
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
    );

    await expect(
      Mutation.uploadMapImage(
        undefined,
        { mapId: "map-1", file: makeFile() },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
    expect(mapService.uploadImage).not.toHaveBeenCalled();
  });

  it("rejects an image whose pixel dimensions exceed the cap", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    const imageStorage = makeImageStorage();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    imageSizeMock.mockReturnValue({ width: 60_000, height: 60_000 });
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
      imageStorage,
    );

    await expect(
      Mutation.uploadMapImage(
        undefined,
        { mapId: "map-1", file: makeFile() },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
    expect(imageStorage.save).not.toHaveBeenCalled();
    expect(mapService.uploadImage).not.toHaveBeenCalled();
  });

  it("rejects an oversize file before reading its bytes", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    const imageStorage = makeImageStorage();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
      imageStorage,
    );
    const arrayBuffer = vi.fn(async () => new ArrayBuffer(4));
    const file = {
      name: "huge.png",
      type: "image/png",
      size: 5 * 1024 * 1024 + 1,
      arrayBuffer,
    } as unknown as File;

    await expect(
      Mutation.uploadMapImage(undefined, { mapId: "map-1", file }, context),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
    // The whole point: the oversize file is rejected before it is read into
    // the heap, and before the store is ever asked to save it.
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(imageStorage.save).not.toHaveBeenCalled();
    expect(mapService.uploadImage).not.toHaveBeenCalled();
  });

  it("saves the file, reads its dimensions, and delegates to mapService", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    const imageStorage = makeImageStorage();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    imageSizeMock.mockReturnValue({ width: 2000, height: 1500 });
    imageStorage.save.mockResolvedValue({
      url: "/uploads/map-1/abc.png",
      sizeBytes: 8,
    });
    const updatedMap = { id: "map-1" };
    vi.mocked(mapService.uploadImage).mockResolvedValue(updatedMap as never);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
      imageStorage,
    );
    const file = makeFile({ name: "fantasy-map.png", size: 4321 });

    const result = await Mutation.uploadMapImage(
      undefined,
      { mapId: "map-1", file },
      context,
    );

    expect(imageStorage.save).toHaveBeenCalledWith(
      "map-1",
      expect.objectContaining({ name: "fantasy-map.png", type: "image/png" }),
    );
    expect(mapService.uploadImage).toHaveBeenCalledWith({
      mapId: "map-1",
      url: "/uploads/map-1/abc.png",
      fileName: "fantasy-map.png",
      mimeType: "image/png",
      sizeBytes: 8,
      width: 2000,
      height: 1500,
    });
    expect(result).toBe(updatedMap);
  });
});

describe("map Mutation.uploadMapImage EXIF orientation", () => {
  async function uploadWith(dimensions: Record<string, number>) {
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    const imageStorage = makeImageStorage();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    imageSizeMock.mockReturnValue(dimensions);
    imageStorage.save.mockResolvedValue({
      url: "/uploads/map-1/abc.jpg",
      sizeBytes: 8,
    });
    vi.mocked(mapService.uploadImage).mockResolvedValue({
      id: "map-1",
    } as never);
    const context = makeContext(
      makeMarkerService(),
      makeTerritoryService(),
      campaignMemberService,
      authenticatedUser,
      mapService,
      imageStorage,
    );
    await Mutation.uploadMapImage(
      undefined,
      {
        mapId: "map-1",
        file: makeFile({ name: "photo.jpg", type: "image/jpeg" }),
      },
      context,
    );
    return vi.mocked(mapService.uploadImage).mock.calls[0][0];
  }

  // Browsers draw a quarter-turned photo rotated, so its bounds must be too.
  it.each([5, 6, 7, 8])(
    "swaps width and height for orientation %i",
    async (orientation) => {
      const input = await uploadWith({
        width: 4032,
        height: 3024,
        orientation,
      });
      expect(input).toMatchObject({ width: 3024, height: 4032 });
    },
  );

  it.each([1, 2, 3, 4])(
    "keeps the stored dimensions for orientation %i",
    async (orientation) => {
      const input = await uploadWith({
        width: 4032,
        height: 3024,
        orientation,
      });
      expect(input).toMatchObject({ width: 4032, height: 3024 });
    },
  );
});

describe("map Mutation.removeMapImage", () => {
  it("rejects with FORBIDDEN when the member's role cannot write", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
    );

    await expect(
      Mutation.removeMapImage(undefined, { mapId: "map-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(mapService.removeImage).not.toHaveBeenCalled();
  });

  it("delegates to mapService for a campaign writer", async () => {
    const markerService = makeMarkerService();
    const territoryService = makeTerritoryService();
    const campaignMemberService = makeCampaignMemberService();
    const mapService = makeMapService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    vi.mocked(mapService.removeImage).mockResolvedValue(defaultMap);
    const context = makeContext(
      markerService,
      territoryService,
      campaignMemberService,
      authenticatedUser,
      mapService,
    );

    const result = await Mutation.removeMapImage(
      undefined,
      { mapId: "map-1" },
      context,
    );

    expect(mapService.removeImage).toHaveBeenCalledWith("map-1");
    expect(result).toBe(defaultMap);
  });
});

describe("map Mutation.forceSyncViewport", () => {
  const player1Id = "player-1";
  const player2Id = "player-2";

  const roster = [
    writerMembership,
    CampaignMember.create({
      campaignId: "campaign-1",
      userId: UserId.fromString(player1Id),
      role: "PLAYER",
    }),
    CampaignMember.create({
      campaignId: "campaign-1",
      userId: UserId.fromString(player2Id),
      role: "PLAYER",
    }),
  ];

  function makeForceSyncContext(
    campaignMemberService: CampaignMemberService,
    currentUser: User | null,
    pubSub = createPubSub<PubSubChannels>(),
    mapService: MapService = makeMapService(),
    isScenario = false,
  ): GraphQLContext {
    return {
      campaignMemberService,
      campaignService: {
        getCampaignById: vi.fn().mockResolvedValue({ IsScenario: isScenario }),
      },
      mapService,
      requestCache: new RequestCache(
        {} as unknown as EntityService,
        campaignMemberService,
      ),
      currentUser,
      pubSub,
    } as GraphQLContext;
  }

  const validInput = {
    campaignId: "campaign-1",
    mapId: "map-1",
    center: { lat: 12, lng: 34 },
    zoom: 9,
    target: { allPlayers: false, userIds: [player1Id] },
  };

  it("refuses to sync a Storyteller-only map without publishing", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    const mapService = makeMapService();
    vi.mocked(mapService.getMap).mockResolvedValue(
      GameMap.create({
        campaignId: "campaign-1",
        name: "Undercroft",
        visibility: MapVisibility.STORYTELLER,
      }),
    );
    const pubSub = createPubSub<PubSubChannels>();
    const publish = vi.spyOn(pubSub, "publish");
    const context = makeForceSyncContext(
      campaignMemberService,
      authenticatedUser,
      pubSub,
      mapService,
    );

    await expect(
      Mutation.forceSyncViewport(undefined, { input: validInput }, context),
    ).rejects.toMatchObject({
      message: "Make this map visible to players before syncing it.",
      extensions: { code: "BAD_USER_INPUT" },
    });
    expect(publish).not.toHaveBeenCalled();
  });

  it("refuses in a scenario workspace without publishing", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    const pubSub = createPubSub<PubSubChannels>();
    const publish = vi.spyOn(pubSub, "publish");
    const context = makeForceSyncContext(
      campaignMemberService,
      authenticatedUser,
      pubSub,
      makeMapService(),
      true,
    );

    await expect(
      Mutation.forceSyncViewport(undefined, { input: validInput }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(publish).not.toHaveBeenCalled();
  });

  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const campaignMemberService = makeCampaignMemberService();
    const context = makeForceSyncContext(campaignMemberService, loggedOutUser);

    await expect(
      Mutation.forceSyncViewport(undefined, { input: validInput }, context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    expect(campaignMemberService.listMembers).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when the caller cannot broadcast (e.g. a Player)", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      playerMembership,
    );
    const context = makeForceSyncContext(
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.forceSyncViewport(undefined, { input: validInput }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(campaignMemberService.listMembers).not.toHaveBeenCalled();
  });

  it("rejects a map from another campaign without publishing", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    vi.mocked(campaignMemberService.listMembers).mockResolvedValue(roster);
    const mapService = makeMapService();
    vi.mocked(mapService.getMap).mockResolvedValue(
      GameMap.create({ campaignId: "campaign-2", name: "Elsewhere" }),
    );
    const pubSub = createPubSub<PubSubChannels>();
    const publishSpy = vi.spyOn(pubSub, "publish");
    const context = makeForceSyncContext(
      campaignMemberService,
      authenticatedUser,
      pubSub,
      mapService,
    );

    await expect(
      Mutation.forceSyncViewport(undefined, { input: validInput }, context),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
    expect(publishSpy).not.toHaveBeenCalled();
  });

  it("rejects a map that does not exist without publishing", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    vi.mocked(campaignMemberService.listMembers).mockResolvedValue(roster);
    const mapService = makeMapService();
    vi.mocked(mapService.getMap).mockRejectedValue(
      new NotFoundError("Map not found."),
    );
    const pubSub = createPubSub<PubSubChannels>();
    const publishSpy = vi.spyOn(pubSub, "publish");
    const context = makeForceSyncContext(
      campaignMemberService,
      authenticatedUser,
      pubSub,
      mapService,
    );

    await expect(
      Mutation.forceSyncViewport(undefined, { input: validInput }, context),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
    expect(publishSpy).not.toHaveBeenCalled();
  });

  it("publishes to the campaign-scoped channel with the resolved target for a single player", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    vi.mocked(campaignMemberService.listMembers).mockResolvedValue(roster);
    const pubSub = createPubSub<PubSubChannels>();
    const publishSpy = vi.spyOn(pubSub, "publish");
    const context = makeForceSyncContext(
      campaignMemberService,
      authenticatedUser,
      pubSub,
    );

    const result = await Mutation.forceSyncViewport(
      undefined,
      { input: validInput },
      context,
    );

    expect(result).toBe(true);
    expect(publishSpy).toHaveBeenCalledWith("forceSyncViewport", "campaign-1", {
      campaignId: "campaign-1",
      mapId: "map-1",
      center: { lat: 12, lng: 34 },
      zoom: 9,
      broadcasterId: authenticatedUser.Id.toString(),
      targetUserIds: [player1Id],
    });
  });

  it("resolves 'all players' to the full PLAYER/OBSERVER roster", async () => {
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      writerMembership,
    );
    vi.mocked(campaignMemberService.listMembers).mockResolvedValue(roster);
    const pubSub = createPubSub<PubSubChannels>();
    const publishSpy = vi.spyOn(pubSub, "publish");
    const context = makeForceSyncContext(
      campaignMemberService,
      authenticatedUser,
      pubSub,
    );
    const input = {
      ...validInput,
      target: { allPlayers: true, userIds: [] },
    };

    await Mutation.forceSyncViewport(undefined, { input }, context);

    expect(publishSpy).toHaveBeenCalledWith(
      "forceSyncViewport",
      "campaign-1",
      expect.objectContaining({
        targetUserIds: expect.arrayContaining([player1Id, player2Id]),
      }),
    );
    const published = publishSpy.mock.calls[0][2] as {
      targetUserIds: string[];
    };
    expect(published.targetUserIds).toHaveLength(2);
  });
});
