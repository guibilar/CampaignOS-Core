import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  GameMap,
  GameMapRepository,
  MapVisibility,
  NotFoundError,
} from "@campaignos/domain";
import { MapService, MapImageFileStore } from "./MapService";

const PAGE = { afterId: "cursor-1", limit: 10 };

function makeRepository(): GameMapRepository {
  return {
    findById: vi.fn(),
    listPageByCampaign: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    isImageUrlReferenced: vi.fn().mockResolvedValue(false),
  };
}

function makeFileStore(): MapImageFileStore {
  return { delete: vi.fn() };
}

const imageProps = {
  url: "/uploads/map-1/abc.png",
  fileName: "map.png",
  mimeType: "image/png",
  sizeBytes: 12345,
  width: 2000,
  height: 1500,
};

// The map's own copy of imageProps: MapService only deletes files under the
// map's own uploads directory.
function ownImage(map: GameMap, file = "abc.png") {
  return { ...imageProps, url: `/uploads/${map.Id.toString()}/${file}` };
}

describe("MapService", () => {
  let repository: GameMapRepository;
  let fileStore: MapImageFileStore;
  let service: MapService;

  beforeEach(() => {
    repository = makeRepository();
    fileStore = makeFileStore();
    service = new MapService(repository, fileStore);
  });

  describe("listMaps", () => {
    it("delegates to the repository", async () => {
      const maps = [
        GameMap.create({ campaignId: "campaign-1", name: "Main Map" }),
      ];
      vi.mocked(repository.listPageByCampaign).mockResolvedValue(maps);

      await expect(service.listMaps("campaign-1", PAGE, "OWNER")).resolves.toBe(
        maps,
      );
      expect(repository.listPageByCampaign).toHaveBeenCalledWith("campaign-1", {
        ...PAGE,
        visibilities: null,
      });
    });

    it("asks for PUBLIC maps only for a player", async () => {
      vi.mocked(repository.listPageByCampaign).mockResolvedValue([]);

      await service.listMaps("campaign-1", PAGE, "PLAYER");

      expect(repository.listPageByCampaign).toHaveBeenCalledWith("campaign-1", {
        ...PAGE,
        visibilities: [MapVisibility.PUBLIC],
      });
    });
  });

  describe("visibility", () => {
    it("answers NotFound for a hidden map below Storyteller tier", () => {
      const map = GameMap.create({
        campaignId: "campaign-1",
        name: "Undercroft",
        visibility: MapVisibility.STORYTELLER,
      });

      expect(() => service.assertMapViewable(map, "PLAYER")).toThrow(
        NotFoundError,
      );
      expect(() => service.assertMapViewable(map, "OWNER")).not.toThrow();
    });

    it("sets a map's visibility and persists it", async () => {
      const map = GameMap.create({ campaignId: "campaign-1", name: "Coast" });
      vi.mocked(repository.findById).mockResolvedValue(map);

      const updated = await service.setMapVisibility(
        map.Id.toString(),
        MapVisibility.STORYTELLER,
      );

      expect(updated.Visibility).toBe(MapVisibility.STORYTELLER);
      expect(repository.update).toHaveBeenCalledWith(map);
    });
  });

  describe("getMap", () => {
    it("throws NotFoundError when the map does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.getMap("missing")).rejects.toThrow(NotFoundError);
    });
  });

  describe("createMap", () => {
    it("creates and persists a map with no image", async () => {
      const map = await service.createMap({
        campaignId: "campaign-1",
        name: "Overworld",
      });

      expect(map.Name).toBe("Overworld");
      expect(map.ImageUrl).toBeNull();
      expect(repository.create).toHaveBeenCalledWith(map);
    });
  });

  describe("renameMap", () => {
    it("renames and persists the map", async () => {
      const map = GameMap.create({ campaignId: "campaign-1", name: "Old" });
      vi.mocked(repository.findById).mockResolvedValue(map);

      const renamed = await service.renameMap(map.Id.toString(), "New");

      expect(renamed.Name).toBe("New");
      expect(repository.update).toHaveBeenCalledWith(map);
    });
  });

  describe("deleteMap", () => {
    it("throws NotFoundError when the map does not exist", async () => {
      vi.mocked(repository.findById).mockResolvedValue(null);

      await expect(service.deleteMap("missing")).rejects.toThrow(NotFoundError);
      expect(repository.delete).not.toHaveBeenCalled();
    });

    it("deletes the map row without touching the file store when it has no image", async () => {
      const map = GameMap.create({
        campaignId: "campaign-1",
        name: "Main Map",
      });
      vi.mocked(repository.findById).mockResolvedValue(map);

      await service.deleteMap(map.Id.toString());

      expect(repository.delete).toHaveBeenCalledWith(map.Id.toString());
      expect(fileStore.delete).not.toHaveBeenCalled();
    });

    it("also deletes the image file when the map has one", async () => {
      const map = GameMap.create({
        campaignId: "campaign-1",
        name: "Main Map",
      });
      map.setImage(ownImage(map));
      vi.mocked(repository.findById).mockResolvedValue(map);

      await service.deleteMap(map.Id.toString());

      expect(fileStore.delete).toHaveBeenCalledWith(ownImage(map).url);
    });
  });

  it("leaves a legacy campaign-directory image on disk while something still names it", async () => {
    // A map predating multiple maps keeps its campaign's url, and a campaign
    // cloned from a scenario used to carry that url over unchanged: deleting
    // by url alone unlinked the source campaign's file.
    const map = GameMap.create({ campaignId: "campaign-1", name: "Main Map" });
    map.setImage({ ...imageProps, url: "/uploads/campaign-1/legacy.png" });
    vi.mocked(repository.findById).mockResolvedValue(map);
    vi.mocked(repository.isImageUrlReferenced).mockResolvedValue(true);

    await service.deleteMap(map.Id.toString());

    expect(repository.isImageUrlReferenced).toHaveBeenCalledWith(
      "/uploads/campaign-1/legacy.png",
    );
    expect(fileStore.delete).not.toHaveBeenCalled();
  });

  // Left on disk once no map pointed at it, a legacy image was gated by
  // campaign membership alone — a hidden map's old picture stayed loadable
  // by anyone who kept the URL.
  it("removes a legacy campaign-directory image once nothing names it", async () => {
    const map = GameMap.create({ campaignId: "campaign-1", name: "Main Map" });
    map.setImage({ ...imageProps, url: "/uploads/campaign-1/legacy.png" });
    vi.mocked(repository.findById).mockResolvedValue(map);

    await service.removeImage(map.Id.toString());

    expect(fileStore.delete).toHaveBeenCalledWith(
      "/uploads/campaign-1/legacy.png",
    );
  });

  it("never touches an image in another record's directory", async () => {
    const map = GameMap.create({ campaignId: "campaign-1", name: "Main Map" });
    map.setImage({ ...imageProps, url: "/uploads/campaign-2/theirs.png" });
    vi.mocked(repository.findById).mockResolvedValue(map);

    await service.deleteMap(map.Id.toString());

    expect(repository.isImageUrlReferenced).not.toHaveBeenCalled();
    expect(fileStore.delete).not.toHaveBeenCalled();
  });

  describe("uploadImage", () => {
    it("sets the image on the map and persists it", async () => {
      const map = GameMap.create({
        campaignId: "campaign-1",
        name: "Main Map",
      });
      vi.mocked(repository.findById).mockResolvedValue(map);

      const updated = await service.uploadImage({
        mapId: map.Id.toString(),
        ...imageProps,
      });

      expect(updated.ImageUrl).toBe(imageProps.url);
      expect(repository.update).toHaveBeenCalledWith(map);
      expect(fileStore.delete).not.toHaveBeenCalled();
    });

    it("deletes the previous image file when replacing it with a different url", async () => {
      const map = GameMap.create({
        campaignId: "campaign-1",
        name: "Main Map",
      });
      map.setImage(ownImage(map));
      vi.mocked(repository.findById).mockResolvedValue(map);

      const replacement = ownImage(map, "def.png");
      await service.uploadImage({ mapId: map.Id.toString(), ...replacement });

      expect(fileStore.delete).toHaveBeenCalledWith(ownImage(map).url);
    });
  });

  describe("removeImage", () => {
    it("throws NotFoundError when the map has no image", async () => {
      const map = GameMap.create({
        campaignId: "campaign-1",
        name: "Main Map",
      });
      vi.mocked(repository.findById).mockResolvedValue(map);

      await expect(service.removeImage(map.Id.toString())).rejects.toThrow(
        NotFoundError,
      );
    });

    it("clears the image, persists, and deletes the file", async () => {
      const map = GameMap.create({
        campaignId: "campaign-1",
        name: "Main Map",
      });
      const own = ownImage(map);
      map.setImage(own);
      vi.mocked(repository.findById).mockResolvedValue(map);

      const updated = await service.removeImage(map.Id.toString());

      expect(updated.ImageUrl).toBeNull();
      expect(repository.update).toHaveBeenCalledWith(map);
      expect(fileStore.delete).toHaveBeenCalledWith(own.url);
    });

    it("still succeeds when deleting the old file fails", async () => {
      const map = GameMap.create({
        campaignId: "campaign-1",
        name: "Main Map",
      });
      const own = ownImage(map);
      map.setImage(own);
      vi.mocked(repository.findById).mockResolvedValue(map);
      vi.mocked(fileStore.delete).mockRejectedValue(new Error("EACCES"));
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      const updated = await service.removeImage(map.Id.toString());

      expect(updated.ImageUrl).toBeNull();
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });
  });

  it("a failed delete of the replaced image doesn't fail the upload", async () => {
    const map = GameMap.create({ campaignId: "campaign-1", name: "Main Map" });
    map.setImage(ownImage(map));
    vi.mocked(repository.findById).mockResolvedValue(map);
    vi.mocked(fileStore.delete).mockRejectedValue(new Error("EBUSY"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      service.uploadImage({
        ...ownImage(map),
        mapId: map.Id.toString(),
        url: `/uploads/${map.Id.toString()}/replacement.png`,
      }),
    ).resolves.toBeDefined();
    errorSpy.mockRestore();
  });
});
