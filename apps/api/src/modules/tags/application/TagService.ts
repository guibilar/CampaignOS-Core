import {
  Entity,
  EntityId,
  type EntityViewer,
  EntityRepository,
  NotFoundError,
  Tag,
  TagId,
  TagRepository,
  ValidationError,
} from "@campaignos/domain";

export class TagService {
  constructor(
    private readonly tagRepository: TagRepository,
    private readonly entityRepository: EntityRepository,
  ) {}

  listCampaignTags(campaignId: string, viewer: EntityViewer) {
    return this.tagRepository.findVisibleByCampaign(campaignId, viewer);
  }

  /**
   * The tags of many already-loaded entities in one read, keyed by entity id.
   * Unlike listEntityTags it does not re-load each entity to prove it exists:
   * its caller (Entity.tags) is resolving a field on the entity itself.
   */
  listTagsForEntities(entityIds: string[]): Promise<Map<string, Tag[]>> {
    return this.tagRepository.findByEntities(entityIds);
  }

  async listEntityTags(entityId: string) {
    await this.getEntityOrThrow(entityId);

    return this.tagRepository.findByEntity(entityId);
  }

  async addTagToEntity(entityId: string, name: string): Promise<Entity> {
    const entity = await this.getEntityOrThrow(entityId);
    const normalizedName = Tag.normalize(name);

    let tag = await this.tagRepository.findByCampaignAndName(
      entity.CampaignId,
      normalizedName,
    );

    if (!tag) {
      await this.tagRepository.create(
        Tag.create({ campaignId: entity.CampaignId, name }),
      );
      // Re-fetch rather than reusing the in-memory Tag: a concurrent
      // addTagToEntity call for the same name may have won the race and
      // persisted a different id, which create() swallows as a no-op.
      tag = await this.tagRepository.findByCampaignAndName(
        entity.CampaignId,
        normalizedName,
      );
    }

    if (!tag) {
      throw new NotFoundError("Tag not found after creation.");
    }

    await this.tagRepository.attachToEntity(tag.Id, entityId);

    return entity;
  }

  async removeTagFromEntity(entityId: string, tagId: string): Promise<Entity> {
    const entity = await this.getEntityOrThrow(entityId);
    const parsedTagId = TagId.fromString(tagId);

    // Defense-in-depth (KAN-238): assert the tag is scoped to the entity's own
    // campaign before touching the join table, mirroring how addTagToEntity
    // only ever resolves tags via entity.CampaignId and how
    // RelationshipService.validateEntityInCampaign rejects a cross-campaign
    // reference. A tag that resolves to a *different* campaign is never a
    // legitimate detach target. A missing tag stays a no-op — detach is
    // idempotent and removing an absent join is harmless, so this preserves
    // the existing error conventions rather than turning it into a throw.
    const tag = await this.tagRepository.findById(parsedTagId);

    if (tag && tag.CampaignId !== entity.CampaignId) {
      throw new ValidationError("Tag does not belong to this campaign.");
    }

    await this.tagRepository.detachFromEntity(parsedTagId, entityId);

    return entity;
  }

  private async getEntityOrThrow(entityId: string): Promise<Entity> {
    const entity = await this.entityRepository.findById(
      EntityId.fromString(entityId),
    );

    if (!entity) {
      throw new NotFoundError("Entity not found.");
    }

    return entity;
  }
}
