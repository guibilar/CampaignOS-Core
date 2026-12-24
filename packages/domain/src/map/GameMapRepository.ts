import { GameMap } from "./GameMap";
import type { PageQuery } from "./PageQuery";

export interface GameMapRepository {
  findById(id: string): Promise<GameMap | null>;

  /**
   * One keyset page of a campaign's maps, oldest first. Replaces a read capped
   * at 500 rows that silently dropped every map after the 500th.
   */
  listPageByCampaign(campaignId: string, page: PageQuery): Promise<GameMap[]>;

  create(map: GameMap): Promise<void>;

  /**
   * Writes only the columns this request changed, and only while the map
   * still exists (NotFoundError otherwise — never a re-insert). The image
   * columns travel as one group and are written only if the map still has
   * the image this request read; a concurrent upload or removal in between
   * is a ValidationError rather than a silent overwrite that would point
   * the map at a file the other request already unlinked.
   */
  update(map: GameMap): Promise<void>;

  /** NotFoundError when the map is already gone. */
  delete(id: string): Promise<void>;

  /**
   * Whether any record still names this upload path as its image — any map,
   * in any campaign, or any campaign's desktop background. A map image from
   * before maps had ids of their own lives in its campaign's directory, and a
   * scenario clone used to copy such a url verbatim into another campaign,
   * so a file there can only be removed once nothing points at it.
   */
  isImageUrlReferenced(url: string): Promise<boolean>;
}
