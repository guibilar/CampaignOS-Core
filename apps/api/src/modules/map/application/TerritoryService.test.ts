import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  Entity,
  EntityCategory,
  EntityRepository,
  GameMap,
  GameMapRepository,
  NotFoundError,
  Territory,
  TerritoryRepository,
  ValidationError,
  MapVisibility,
} from "@campaignos/domain";
import { TerritoryService } from "./TerritoryService";

const PAGE = { afterId: "cursor-1", limit: 10 };

function makeRepository(): TerritoryRepository {
  return {
    findById: vi.fn(),
    findPageByMap: vi.fn(),
    findByEntity: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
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

const createDto = {
  campaignId: "campaign-1",
  mapId: "map-1",
  name: "Thornwood",
  type: "region",
  geometry: {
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
  },
};

describe("TerritoryService", () => {
  let repository: TerritoryRepository;
  let entityRepository: EntityRepository;
  let mapRepository: GameMapRepository;
  let service: TerritoryService;

  beforeEach(() => {
    repository = makeRepository();
    entityRepository = makeEntityRepository();
    mapRepository = makeMapRepository();
    vi.mocked(mapRepository.findById).mockResolvedValue(
      GameMap.create({ campaignId: "campaign-1", name: "Main Map" }),
    );
    service = new TerritoryService(repository, entityRepository, mapRepository);
  });

  describe("createTerritory", () => {
    it("creates and persists a territory", async () => {
      const territory = await service.createTerritory(createDto);

      expect(territory.Name).toBe("Thornwood");
      expect(repository.create).toHaveBeenCalledWith(territory);
    });

    it("rejects a map that does not exist", async () => {
      vi.mocked(mapRepository.findById).mockResolvedValue(null);

      await expect(service.createTerritory(createDto)).rejects.toThrow(
        NotFoundError,
      );
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("rejects a map from a different campaign", async () => {
      vi.mocked(mapRepository.findById).mockResolvedValue(
        GameMap.create({ campaignId: "campaign-2", name: "Other Map" }),
      );

      await expect(service.createTerritory(createDto)).rejects.toThrow(
        ValidationError,
      );
      expect(repository.create).not.toHaveBeenCalled();
    });
  });

  describe("blank entityId", () => {
    it("treats a blank entityId on create as unlinked instead of reaching the foreign key", async () => {
      const territory = await service.createTerritory({
        ...createDto,
        entityId: "",
      });

      expect(territory.EntityId).toBeNull();
      expect(entityRepository.findById).not.toHaveBeenCalled();
    });

    it("treats a blank entityId on update as unlinking", async () => {
      const territory = Territory.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(territory);

      const updated = await service.updateTerritory({
        id: territory.Id.toString(),
        entityId: " ",
      });

      expect(updated.EntityId).toBeNull();
    });
  });

  describe("updateTerritory", () => {
    it("throws NotFoundError when the territory does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.updateTerritory({ id: "missing" })).rejects.toThrow(
        NotFoundError,
      );
    });

    it("renames, changes type, geometry, and description", async () => {
      const territory = Territory.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(territory);
      const newGeometry = {
        type: "Polygon",
        coordinates: [
          [
            [5, 5],
            [6, 5],
            [6, 6],
            [5, 5],
          ],
        ],
      };

      const updated = await service.updateTerritory({
        id: territory.Id.toString(),
        name: "Blackwood",
        type: "district",
        geometry: newGeometry,
        description: "Updated.",
      });

      expect(updated.Name).toBe("Blackwood");
      expect(updated.Type).toBe("district");
      expect(updated.Geometry).toEqual(newGeometry);
      expect(updated.Description).toBe("Updated.");
      expect(repository.update).toHaveBeenCalledWith(territory);
    });
  });

  describe("deleteTerritory", () => {
    it("throws NotFoundError when the territory does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.deleteTerritory("missing")).rejects.toThrow(
        NotFoundError,
      );
      expect(repository.delete).not.toHaveBeenCalled();
    });

    it("deletes the territory", async () => {
      const territory = Territory.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(territory);

      await service.deleteTerritory(territory.Id.toString());

      expect(repository.delete).toHaveBeenCalledWith(territory.Id);
    });
  });

  describe("getTerritory", () => {
    it("throws NotFoundError when the territory does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.getTerritory("missing")).rejects.toThrow(
        NotFoundError,
      );
    });

    it("returns the territory when found", async () => {
      const territory = Territory.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(territory);

      await expect(service.getTerritory(territory.Id.toString())).resolves.toBe(
        territory,
      );
    });
  });

  describe("listTerritories", () => {
    it("delegates to the repository", async () => {
      const territories = [Territory.create(createDto)];
      vi.mocked(repository.findPageByMap).mockResolvedValue(territories);

      await expect(
        service.listTerritories("campaign-1", "map-1", PAGE, "OWNER"),
      ).resolves.toBe(territories);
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
        service.listTerritories("campaign-1", "map-1", PAGE, "OWNER"),
      ).rejects.toThrow(NotFoundError);
      expect(repository.findPageByMap).not.toHaveBeenCalled();
    });

    // Same error as the cross-campaign case above, on purpose: a foreign map
    // id must be indistinguishable from one that never existed.
    it("throws NotFoundError when the map does not exist", async () => {
      vi.mocked(mapRepository.findById).mockResolvedValue(null);

      await expect(
        service.listTerritories("campaign-1", "map-1", PAGE, "OWNER"),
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
        name: "Thornwood",
      });
    }

    it("links a territory to a LOCATION-category entity in the same campaign", async () => {
      vi.mocked(entityRepository.findById).mockResolvedValue(
        entityInCampaign("campaign-1", EntityCategory.LOCATION),
      );

      const territory = await service.createTerritory({
        ...createDto,
        entityId: "entity-1",
      });

      expect(territory.EntityId).toBe("entity-1");
    });

    it("links a territory to an ORGANIZATION-category entity in the same campaign", async () => {
      vi.mocked(entityRepository.findById).mockResolvedValue(
        entityInCampaign("campaign-1", EntityCategory.ORGANIZATION),
      );

      const territory = await service.createTerritory({
        ...createDto,
        entityId: "entity-1",
      });

      expect(territory.EntityId).toBe("entity-1");
    });

    it("rejects an entity that is neither ORGANIZATION nor LOCATION-category", async () => {
      vi.mocked(entityRepository.findById).mockResolvedValue(
        entityInCampaign("campaign-1", EntityCategory.CHARACTER),
      );

      await expect(
        service.createTerritory({ ...createDto, entityId: "entity-1" }),
      ).rejects.toThrow(ValidationError);
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("rejects an entity from a different campaign", async () => {
      vi.mocked(entityRepository.findById).mockResolvedValue(
        entityInCampaign("campaign-2"),
      );

      await expect(
        service.createTerritory({ ...createDto, entityId: "entity-1" }),
      ).rejects.toThrow(ValidationError);
      expect(repository.create).not.toHaveBeenCalled();
    });

    it("unlinks on an explicit null without looking the entity up", async () => {
      const existing = Territory.create({ ...createDto, entityId: "entity-1" });
      vi.mocked(repository.findById).mockResolvedValue(existing);

      const territory = await service.updateTerritory({
        id: existing.Id.toString(),
        entityId: null,
      });

      expect(territory.EntityId).toBeNull();
      expect(entityRepository.findById).not.toHaveBeenCalled();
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
        service.listTerritories("campaign-1", "map-1", PAGE, "PLAYER"),
      ).rejects.toThrow(NotFoundError);
      expect(repository.findPageByMap).not.toHaveBeenCalled();
    });

    it("asks the repository for PUBLIC rows only for a player", async () => {
      vi.mocked(mapRepository.findById).mockResolvedValue(
        GameMap.create({ campaignId: "campaign-1", name: "Coast" }),
      );
      vi.mocked(repository.findPageByMap).mockResolvedValue([]);

      await service.listTerritories("campaign-1", "map-1", PAGE, "OBSERVER");

      expect(repository.findPageByMap).toHaveBeenCalledWith("map-1", {
        ...PAGE,
        visibilities: [MapVisibility.PUBLIC],
      });
    });

    it("filters Map Appearances by the viewer's role", async () => {
      vi.mocked(repository.findByEntity).mockResolvedValue([]);

      await service.listTerritoriesForEntity("entity-1", "PLAYER");
      await service.listTerritoriesForEntity("entity-1", "STORYTELLER");

      expect(repository.findByEntity).toHaveBeenNthCalledWith(1, "entity-1", [
        MapVisibility.PUBLIC,
      ]);
      expect(repository.findByEntity).toHaveBeenNthCalledWith(
        2,
        "entity-1",
        null,
      );
    });

    it("refuses a direct read of a public territory on a hidden map", async () => {
      const territory = Territory.create(createDto);
      vi.mocked(mapRepository.findById).mockResolvedValue(
        GameMap.create({
          campaignId: "campaign-1",
          name: "Undercroft",
          visibility: MapVisibility.STORYTELLER,
        }),
      );

      await expect(
        service.assertTerritoryViewable(territory, "PLAYER"),
      ).rejects.toThrow(NotFoundError);
      await expect(
        service.assertTerritoryViewable(territory, "CO_STORYTELLER"),
      ).resolves.toBeUndefined();
    });

    it("refuses a direct read of a hidden territory without loading its map", async () => {
      const territory = Territory.create({
        ...createDto,
        visibility: MapVisibility.STORYTELLER,
      });

      await expect(
        service.assertTerritoryViewable(territory, "OBSERVER"),
      ).rejects.toThrow(NotFoundError);
      expect(mapRepository.findById).not.toHaveBeenCalled();
    });

    it("changes visibility on update", async () => {
      const territory = Territory.create(createDto);
      vi.mocked(repository.findById).mockResolvedValue(territory);

      const updated = await service.updateTerritory({
        id: territory.Id.toString(),
        visibility: MapVisibility.STORYTELLER,
      });

      expect(updated.Visibility).toBe(MapVisibility.STORYTELLER);
      expect(repository.update).toHaveBeenCalledWith(territory);
    });
  });
});
