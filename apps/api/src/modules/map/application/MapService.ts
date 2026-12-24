import {
  canViewMapVisibility,
  GameMap,
  GameMapRepository,
  MapVisibility,
  NotFoundError,
  PageQuery,
  readableMapVisibilities,
  type CampaignRole,
} from "@campaignos/domain";

export interface MapImageFileStore {
  delete(url: string): Promise<void>;
}

export interface CreateMapDto {
  campaignId: string;
  name: string;
  visibility?: MapVisibility;
}

export interface UploadMapImageDto {
  mapId: string;
  url: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
}

export class MapService {
  constructor(
    private readonly repository: GameMapRepository,
    private readonly fileStore: MapImageFileStore,
  ) {}

  /** The maps `viewerRole` may see — the cut is made in the query. */
  async listMaps(
    campaignId: string,
    page: PageQuery,
    viewerRole: CampaignRole,
  ): Promise<GameMap[]> {
    return this.repository.listPageByCampaign(campaignId, {
      ...page,
      visibilities: readableMapVisibilities(viewerRole),
    });
  }

  /**
   * NotFoundError, not ForbiddenError, for a map the viewer can't see: the
   * same answer as a map that was never there, so a hidden map's id can't be
   * confirmed by asking for it.
   */
  assertMapViewable(map: GameMap, viewerRole: CampaignRole): void {
    if (!canViewMapVisibility(map.Visibility, viewerRole)) {
      throw new NotFoundError("Map not found.");
    }
  }

  async setMapVisibility(
    id: string,
    visibility: MapVisibility,
  ): Promise<GameMap> {
    const map = await this.getMap(id);

    map.changeVisibility(visibility);

    await this.repository.update(map);

    return map;
  }

  async getMap(id: string): Promise<GameMap> {
    const map = await this.repository.findById(id);

    if (!map) {
      throw new NotFoundError("Map not found.");
    }

    return map;
  }

  async createMap(dto: CreateMapDto): Promise<GameMap> {
    const map = GameMap.create(dto);

    await this.repository.create(map);

    return map;
  }

  async renameMap(id: string, name: string): Promise<GameMap> {
    const map = await this.getMap(id);

    map.rename(name);

    await this.repository.update(map);

    return map;
  }

  // Deletes the map row (cascading its markers/territories at the DB layer)
  // and, if it had one, its image file on disk.
  async deleteMap(id: string): Promise<void> {
    const map = await this.getMap(id);

    await this.repository.delete(id);

    await this.deleteOwnImage(id, map.ImageUrl, map.CampaignId);
  }

  // Removes an image file only when this map's own uploads directory holds
  // it. A map's url is not always its own: one predating multiple maps lives
  // under its campaign's id, and a campaign cloned from a scenario used to
  // carry such a url over unchanged — so deleting by url alone could unlink
  // the SOURCE campaign's file. Anything in another record's directory is left
  // on disk; an orphan is cheaper than another campaign's broken map.
  //
  // Best-effort: every caller runs this after the row change has already
  // committed, so a failed unlink must not turn into an error for a change
  // that happened. Worse, uploadImage runs inside saveAndCommit's commit
  // callback, and a throw there makes the store delete the NEW file the row
  // now points at — a broken map image to save an orphan.
  //
  // The one exception is a legacy image in the map's own campaign directory:
  // left on disk once the map stopped pointing at it, the uploads route no
  // longer found a map to gate it by and served it on membership alone — so a
  // player who kept the URL could still load a hidden map's old picture. It is
  // removed once nothing (no map in any campaign, no desktop background)
  // still names it, which is what makes the cloned-campaign case safe.
  private async deleteOwnImage(
    mapId: string,
    url: string | null | undefined,
    campaignId: string,
  ): Promise<void> {
    if (!url) {
      return;
    }
    const ownDirectory = url.startsWith(`/uploads/${mapId}/`);
    const legacyCampaignDirectory = url.startsWith(`/uploads/${campaignId}/`);
    if (!ownDirectory && !legacyCampaignDirectory) {
      return;
    }
    try {
      if (!ownDirectory && (await this.repository.isImageUrlReferenced(url))) {
        return;
      }
      await this.fileStore.delete(url);
    } catch (error) {
      console.error("[maps] couldn't delete a replaced map image", error);
    }
  }

  // Always targets an explicit map id — unlike the old campaign-scoped
  // "upload replaces the campaign's one image" behavior, this always sets
  // the image on the map the caller named, replacing any image already on
  // it in place (same map id, same idiom as GameMap.setImage).
  async uploadImage(dto: UploadMapImageDto): Promise<GameMap> {
    const map = await this.getMap(dto.mapId);
    const previousUrl = map.ImageUrl;

    map.setImage(dto);

    await this.repository.update(map);

    if (previousUrl && previousUrl !== map.ImageUrl) {
      await this.deleteOwnImage(map.Id.toString(), previousUrl, map.CampaignId);
    }

    return map;
  }

  async removeImage(mapId: string): Promise<GameMap> {
    const map = await this.getMap(mapId);

    if (!map.ImageUrl) {
      throw new NotFoundError("Map image not found.");
    }

    const previousUrl = map.ImageUrl;

    map.clearImage();

    await this.repository.update(map);
    await this.deleteOwnImage(mapId, previousUrl, map.CampaignId);

    return map;
  }
}
