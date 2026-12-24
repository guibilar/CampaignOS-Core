import type { EntityViewer } from "../entity/EntityRepository";
import { Tag } from "./Tag";
import { TagId } from "./TagId";

export interface TagRepository {
  findById(id: TagId): Promise<Tag | null>;

  findByCampaign(campaignId: string): Promise<Tag[]>;

  /**
   * `findByEntity` for many entities in one read, keyed by entity id. An
   * entity with no tags is absent from the map. Each list has the same order
   * and per-entity cap as `findByEntity`.
   */
  findByEntities(entityIds: string[]): Promise<Map<string, Tag[]>>;

  /**
   * The campaign's tags as `viewer` may see them: every tag for the
   * Storyteller tier, otherwise only tags worn by at least one live entity
   * the viewer can see (canViewEntity, applied in the query). A tag name is
   * authored text about an entity — "faction:the-betrayer" on a hidden NPC
   * says as much as the NPC's own description would.
   */
  findVisibleByCampaign(
    campaignId: string,
    viewer: EntityViewer,
  ): Promise<Tag[]>;

  findByCampaignAndName(campaignId: string, name: string): Promise<Tag | null>;

  findByEntity(entityId: string): Promise<Tag[]>;

  create(entity: Tag): Promise<void>;

  attachToEntity(tagId: TagId, entityId: string): Promise<void>;

  detachFromEntity(tagId: TagId, entityId: string): Promise<void>;

  /**
   * Removes every tag attachment for the entity, leaving the tags
   * themselves alone. EntityTag is a pure join row with nothing authored on
   * it, so unlike a relationship this is a hard delete.
   */
  detachAllFromEntity(entityId: string): Promise<void>;
}
