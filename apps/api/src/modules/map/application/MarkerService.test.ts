import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  Entity,
  EntityCategory,
  EntityRepository,
  GameMap,
  GameMapRepository,
  Marker,
  MarkerRepository,
  NotFoundError,
  ValidationError,
  MapVisibility,
} from "@campaignos/domain";
import { MarkerService } from "./MarkerService";

const PAGE = { afterId: "cursor-1", limit: 10 };

function makeRepository(): MarkerRepository {
  return {
    findById: vi.fn(),
    findPageByMap: vi.fn(),
    findByEntity: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };
}

function makeEntityRepository(): EntityRepository {
  return {
    findById: vi.fn(),
    findByCampaign: vi.fn(),
    existsByName: vi.fn(),
    findByName: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  };
}

function makeMapRepository(): GameMapRepository {
  return {
    findById: vi.fn(),
    listPageByCampaign: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    isImageUrlReferenced: vi.fn(),
  };
}

const createDto = {
  campaignId: "campaign-1",
  mapId: "map-1",
  name: "Old Mill",
  lat: 51.505,
  lng: -0.09,
};

describe("MarkerService", () => {
  let repository: MarkerRepository;
  let entityRepository: EntityRepository;
  let mapRepository: GameMapRepository;
  let service: MarkerService;

  beforeEach(() => {
    repository = makeRepository();
    entityRepository = makeEntityRepository();
    mapRepository = makeMapRepository();
    vi.mocked(mapRepository.findById).mockResolvedValue(
      GameMap.create({ campaignId: "campaign-1", name: "Main Map" }),
    );
    service = new MarkerService(repository, entityRepository, mapRepository);
  });

  describe("createMarker", () => {
    it("creates and persists a marker", async () => {
      const marker = await service.createMarker(createDto);

      expect(marker.Name).toBe("Old Mill");
      expect(repository.create).toHaveBeenCalledWith(marker);
    });

    it("rejects a map that does not exist", async () => {
      vi.mocked(mapRepository.findById).mockResolvedValue(null);

      await expect(service.createMarker(createDto)).rejects.toThrow(
        NotFoundError,
      );
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("rejects a map from a different campaign", async () => {
      vi.mocked(mapRepository.findById).mockResolvedValue(
        GameMap.create({ campaignId: "campaign-2", name: "Other Map" }),
      );

      await expect(service.createMarker(createDto)).rejects.toThrow(
        ValidationError,
      );
      expect(repository.create).not.toHaveBeenCalled();
    });
  });

  describe("blank entityId", () => {
    it("treats a blank entityId on create as unlinked instead of reaching the foreign key", async () => {
      const marker = await service.createMarker({
        ...createDto,
        entityId: "  ",
      });

      expect(marker.EntityId).toBeNull();
      expect(entityRepository.findById).not.toHaveBeenCalled();
      expect(repository.create).toHaveBeenCalledWith(marker);
    });

    it("treats a blank entityId on update as unlinking", async () => {
      const marker = Marker.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(marker);

      const updated = await service.updateMarker({
        id: marker.Id.toString(),
        entityId: "",
      });

      expect(updated.EntityId).toBeNull();
      expect(repository.update).toHaveBeenCalledWith(marker);
    });
  });

  describe("updateMarker", () => {
    it("throws NotFoundError when the marker does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.updateMarker({ id: "missing" })).rejects.toThrow(
        NotFoundError,
      );
    });

    it("renames, moves, and changes description", async () => {
      const marker = Marker.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(marker);

      const updated = await service.updateMarker({
        id: marker.Id.toString(),
        name: "New Mill",
        lat: 10,
        lng: 20,
        description: "Rebuilt.",
      });

      expect(updated.Name).toBe("New Mill");
      expect(updated.Lat).toBe(10);
      expect(updated.Lng).toBe(20);
      expect(updated.Description).toBe("Rebuilt.");
      expect(repository.update).toHaveBeenCalledWith(marker);
    });

    it("only moves lat when lng is omitted", async () => {
      const marker = Marker.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(marker);

      const updated = await service.updateMarker({
        id: marker.Id.toString(),
        lat: 10,
      });

      expect(updated.Lat).toBe(10);
      expect(updated.Lng).toBe(createDto.lng);
    });
  });

  describe("deleteMarker", () => {
    it("throws NotFoundError when the marker does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.deleteMarker("missing")).rejects.toThrow(
        NotFoundError,
      );
      expect(repository.delete).not.toHaveBeenCalled();
    });

    it("deletes the marker", async () => {
      const marker = Marker.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(marker);

      await service.deleteMarker(marker.Id.toString());

      expect(repository.delete).toHaveBeenCalledWith(marker.Id);
    });
  });

  describe("getMarker", () => {
    it("throws NotFoundError when the marker does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.getMarker("missing")).rejects.toThrow(NotFoundError);
    });

    it("returns the marker when found", async () => {
      const marker = Marker.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(marker);

      await expect(service.getMarker(marker.Id.toString())).resolves.toBe(
        marker,
      );
    });
  });

  describe("listMarkers", () => {
    it("delegates to the repository", async () => {
      const markers = [Marker.create(createDto)];
      vi.mocked(repository.findPageByMap).mockResolvedValue(markers);

      await expect(
        service.listMarkers("campaign-1", "map-1", PAGE, "OWNER"),
      ).resolves.toBe(markers);
      expect(repository.findPageByMap).toHaveBeenCalledWith("map-1", {
        ...PAGE,
        visibilities: null,
      });
    });

    // The caller is authorized against the campaign, not the map, so a map
    // belonging to a different campaign must not be readable just because
    // the requester is a member of some campaign.
    it("does not read a map belonging to another campaign", async () => {
      vi.mocked(mapRepository.findById).mockResolvedValue(
        GameMap.create({ campaignId: "campaign-2", name: "Other Map" }),
      );

      await expect(
        service.listMarkers("campaign-1", "map-1", PAGE, "OWNER"),
      ).rejects.toThrow(NotFoundError);
      expect(repository.findPageByMap).not.toHaveBeenCalled();
    });

    // Same error as the cross-campaign case above, on purpose: a foreign map
    // id must be indistinguishable from one that never existed.
    it("throws NotFoundError when the map does not exist", async () => {
      vi.mocked(mapRepository.findById).mockResolvedValue(null);

      await expect(
        service.listMarkers("campaign-1", "map-1", PAGE, "OWNER"),
      ).rejects.toThrow(NotFoundError);
      expect(repository.findPageByMap).not.toHaveBeenCalled();
    });
  });

  describe("entity link", () => {
    function entityInCampaign(
      campaignId: string,
      category: EntityCategory = EntityCategory.LOCATION,
    ): Entity {
      return Entity.create({
        campaignId,
        type: "location",
        category,
        name: "Old Mill",
      });
    }

    it("links a marker to an entity in the same campaign", async () => {
      vi.mocked(entityRepository.findById).mockResolvedValue(
        entityInCampaign("campaign-1"),
      );

      const marker = await service.createMarker({
        ...createDto,
        entityId: "entity-1",
      });

      expect(marker.EntityId).toBe("entity-1");
    });

    it("rejects an entity from a different campaign", async () => {
      vi.mocked(entityRepository.findById).mockResolvedValue(
        entityInCampaign("campaign-2"),
      );

      await expect(
        service.createMarker({ ...createDto, entityId: "entity-1" }),
      ).rejects.toThrow(ValidationError);
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("rejects an entity that isn't LOCATION-category", async () => {
      vi.mocked(entityRepository.findById).mockResolvedValue(
        entityInCampaign("campaign-1", EntityCategory.CHARACTER),
      );

      await expect(
        service.createMarker({ ...createDto, entityId: "entity-1" }),
      ).rejects.toThrow(ValidationError);
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("rejects an entity that does not exist", async () => {
      vi.mocked(entityRepository.findById).mockResolvedValue(null);

      await expect(
        service.createMarker({ ...createDto, entityId: "entity-gone" }),
      ).rejects.toThrow(NotFoundError);
    });

    it("creates without touching the entity repository when unlinked", async () => {
      await service.createMarker(createDto);

      expect(entityRepository.findById).not.toHaveBeenCalled();
    });

    it("unlinks on an explicit null without looking the entity up", async () => {
      const existing = Marker.create({ ...createDto, entityId: "entity-1" });
      vi.mocked(repository.findById).mockResolvedValue(existing);

      const marker = await service.updateMarker({
        id: existing.Id.toString(),
        entityId: null,
      });

      expect(marker.EntityId).toBeNull();
      expect(entityRepository.findById).not.toHaveBeenCalled();
    });

    it("leaves the link untouched when entityId is omitted", async () => {
      const existing = Marker.create({ ...createDto, entityId: "entity-1" });
      vi.mocked(repository.findById).mockResolvedValue(existing);

      const marker = await service.updateMarker({
        id: existing.Id.toString(),
        name: "New Mill",
      });

      expect(marker.EntityId).toBe("entity-1");
    });

    it("validates a relinked entity against the marker's own campaign", async () => {
      const existing = Marker.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(existing);
      vi.mocked(entityRepository.findById).mockResolvedValue(
        entityInCampaign("campaign-2"),
      );

      await expect(
        service.updateMarker({ id: existing.Id.toString(), entityId: "e-1" }),
      ).rejects.toThrow(ValidationError);
    });
  });
  describe("visibility", () => {
    it("hides a STORYTELLER map from a player as if it didn't exist", async () => {
      vi.mocked(mapRepository.findById).mockResolvedValue(
        GameMap.create({
          campaignId: "campaign-1",
          name: "Undercroft",
          visibility: MapVisibility.STORYTELLER,
        }),
      );

      await expect(
        service.listMarkers("campaign-1", "map-1", PAGE, "PLAYER"),
      ).rejects.toThrow(NotFoundError);
      expect(repository.findPageByMap).not.toHaveBeenCalled();
    });

    it("asks the repository for PUBLIC rows only for a player", async () => {
      vi.mocked(mapRepository.findById).mockResolvedValue(
        GameMap.create({ campaignId: "campaign-1", name: "Coast" }),
      );
      vi.mocked(repository.findPageByMap).mockResolvedValue([]);

      await service.listMarkers("campaign-1", "map-1", PAGE, "OBSERVER");

      expect(repository.findPageByMap).toHaveBeenCalledWith("map-1", {
        ...PAGE,
        visibilities: [MapVisibility.PUBLIC],
      });
    });

    it("filters Map Appearances by the viewer's role", async () => {
      vi.mocked(repository.findByEntity).mockResolvedValue([]);

      await service.listMarkersForEntity("entity-1", "PLAYER");
      await service.listMarkersForEntity("entity-1", "STORYTELLER");

      expect(repository.findByEntity).toHaveBeenNthCalledWith(1, "entity-1", [
        MapVisibility.PUBLIC,
      ]);
      expect(repository.findByEntity).toHaveBeenNthCalledWith(
        2,
        "entity-1",
        null,
      );
    });

    it("refuses a direct read of a public marker on a hidden map", async () => {
      const marker = Marker.create(createDto);
      vi.mocked(mapRepository.findById).mockResolvedValue(
        GameMap.create({
          campaignId: "campaign-1",
          name: "Undercroft",
          visibility: MapVisibility.STORYTELLER,
        }),
      );

      await expect(
        service.assertMarkerViewable(marker, "PLAYER"),
      ).rejects.toThrow(NotFoundError);
      await expect(
        service.assertMarkerViewable(marker, "CO_STORYTELLER"),
      ).resolves.toBeUndefined();
    });

    it("refuses a direct read of a hidden marker without loading its map", async () => {
      const marker = Marker.create({
        ...createDto,
        visibility: MapVisibility.STORYTELLER,
      });

      await expect(
        service.assertMarkerViewable(marker, "OBSERVER"),
      ).rejects.toThrow(NotFoundError);
      expect(mapRepository.findById).not.toHaveBeenCalled();
    });

    it("changes visibility on update", async () => {
      const marker = Marker.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(marker);

      const updated = await service.updateMarker({
        id: marker.Id.toString(),
        visibility: MapVisibility.STORYTELLER,
      });

      expect(updated.Visibility).toBe(MapVisibility.STORYTELLER);
      expect(repository.update).toHaveBeenCalledWith(marker);
    });
  });
});

describe("MarkerService.updateMarker with an explicit null", () => {
  it.each(["name", "lat", "lng", "visibility"] as const)(
    "refuses it for %s before reading anything",
    async (field) => {
      const repository = makeRepository();
      const service = new MarkerService(
        repository,
        makeEntityRepository(),
        makeMapRepository(),
      );

      await expect(
        service.updateMarker({ id: "marker-1", [field]: null }),
      ).rejects.toThrow(ValidationError);
      expect(repository.findById).not.toHaveBeenCalled();
    },
  );
});
