import {
  CampaignMemberRepository,
  EntityId,
  EntityRepository,
  NotFoundError,
  Relationship,
  RelationshipEndpoint,
  RelationshipId,
  RelationshipRepository,
  RelationshipViewer,
  RelationshipVisibility,
  UserId,
  ValidationError,
} from "@campaignos/domain";

import {
  MAX_TARGETED_RECIPIENTS,
  resolveCampaignRecipients,
} from "../../../shared/campaignRecipients";

export interface CreateRelationshipDto {
  campaignId: string;
  sourceEntityId: string;
  targetEntityId: string;
  type: string;
  description?: string | null;
  visibility?: RelationshipVisibility;
  recipientIds?: string[];
  concealedEndpoint?: RelationshipEndpoint | null;
}

export interface UpdateRelationshipDto {
  id: string;
  // Repointing a mis-picked endpoint, rather than the delete + recreate KAN-41
  // originally prescribed. Omitted means unchanged; both are validated against
  // the relationship's own campaign, same as at creation.
  sourceEntityId?: string;
  targetEntityId?: string;
  type?: string;
  description?: string | null;
  visibility?: RelationshipVisibility;
  recipientIds?: string[];
  concealedEndpoint?: RelationshipEndpoint | null;
}

export interface RelationshipPageArgs {
  entityId?: string;
  afterId?: string;
  limit: number;
}

export class RelationshipService {
  constructor(
    private readonly repository: RelationshipRepository,
    private readonly entityRepository: EntityRepository,
    private readonly campaignMemberRepository: CampaignMemberRepository,
  ) {}

  async createRelationship(dto: CreateRelationshipDto): Promise<Relationship> {
    await this.validateEntityInCampaign(dto.campaignId, dto.sourceEntityId);
    await this.validateEntityInCampaign(dto.campaignId, dto.targetEntityId);

    const exists = await this.repository.existsByEdge(
      dto.campaignId,
      dto.sourceEntityId,
      dto.targetEntityId,
      dto.type.trim(),
    );

    if (exists) {
      throw new ValidationError(
        "A relationship of this type already exists between these entities.",
      );
    }

    const relationship = Relationship.create({
      ...dto,
      recipientIds: await this.resolveRecipients(
        dto.campaignId,
        dto.visibility ?? RelationshipVisibility.PUBLIC,
        dto.recipientIds ?? [],
      ),
    });

    await this.repository.create(relationship);

    return relationship;
  }

  async updateRelationship(dto: UpdateRelationshipDto): Promise<Relationship> {
    assertNoNullForRequiredFields(dto);

    const relationship = await this.repository.findById(
      RelationshipId.fromString(dto.id),
    );

    if (!relationship) {
      throw new NotFoundError("Relationship not found.");
    }

    // Endpoints and type together form the slot the partial unique index
    // guards, so they're resolved and checked as one before anything is
    // applied — checking type against the old endpoints (or vice versa) would
    // test a triple that never exists.
    const sourceEntityId = dto.sourceEntityId ?? relationship.SourceEntityId;
    const targetEntityId = dto.targetEntityId ?? relationship.TargetEntityId;
    const type = dto.type?.trim() ?? relationship.Type;
    const edgeMoved =
      sourceEntityId !== relationship.SourceEntityId ||
      targetEntityId !== relationship.TargetEntityId ||
      type !== relationship.Type;

    if (edgeMoved) {
      if (sourceEntityId !== relationship.SourceEntityId) {
        await this.validateEntityInCampaign(
          relationship.CampaignId,
          sourceEntityId,
        );
      }

      if (targetEntityId !== relationship.TargetEntityId) {
        await this.validateEntityInCampaign(
          relationship.CampaignId,
          targetEntityId,
        );
      }

      const exists = await this.repository.existsByEdge(
        relationship.CampaignId,
        sourceEntityId,
        targetEntityId,
        type,
        relationship.Id,
      );

      if (exists) {
        throw new ValidationError(
          "A relationship of this type already exists between these entities.",
        );
      }
    }

    if (dto.sourceEntityId !== undefined || dto.targetEntityId !== undefined) {
      relationship.repoint(sourceEntityId, targetEntityId);
    }

    if (dto.type !== undefined) {
      relationship.changeType(dto.type);
    }

    if (dto.description !== undefined) {
      relationship.changeDescription(dto.description);
    }

    if (dto.visibility !== undefined || dto.recipientIds !== undefined) {
      const visibility = dto.visibility ?? relationship.Visibility;
      // Recipients not sent: keep them when the level is unchanged, drop
      // them when it changes. Mirrors NoteService.updateNote.
      const recipientIds =
        dto.recipientIds !== undefined
          ? await this.resolveRecipients(
              relationship.CampaignId,
              visibility,
              dto.recipientIds,
            )
          : visibility === relationship.Visibility
            ? relationship.RecipientIds
            : [];

      relationship.changeVisibility(visibility, recipientIds);
    }

    // Deliberately after repoint(): an explicit concealment names a side of
    // the edge as the caller now sees it, so it overrides repoint()'s
    // entity-following move, which is only the fallback for a caller that
    // moved the ends without restating it.
    if (dto.concealedEndpoint !== undefined) {
      relationship.changeConcealedEndpoint(dto.concealedEndpoint);
    }

    await this.repository.update(relationship);

    return relationship;
  }

  async deleteRelationship(id: string): Promise<void> {
    const relationship = await this.repository.findById(
      RelationshipId.fromString(id),
    );

    if (!relationship) {
      throw new NotFoundError("Relationship not found.");
    }

    relationship.delete();

    await this.repository.softDelete(relationship);
  }

  async getRelationship(id: string): Promise<Relationship> {
    const relationship = await this.repository.findById(
      RelationshipId.fromString(id),
    );

    if (!relationship) {
      throw new NotFoundError("Relationship not found.");
    }

    return relationship;
  }

  /**
   * One page of the relationships `viewer` may see (own level and both
   * endpoints), optionally only those touching `entityId`. Visibility is
   * applied by the repository before the page limit, so a short page (fewer
   * than `limit`) is the end of the list.
   */
  async listVisibleRelationships(
    campaignId: string,
    viewer: RelationshipViewer,
    page: RelationshipPageArgs,
  ): Promise<Relationship[]> {
    return this.repository.findVisiblePage({ campaignId, viewer, ...page });
  }

  private async resolveRecipients(
    campaignId: string,
    visibility: RelationshipVisibility,
    recipientIds: string[],
  ): Promise<UserId[]> {
    // The domain drops recipients below TARGETED; drop them before the lookup
    // too, so a list nobody will read costs nothing to send.
    if (visibility !== RelationshipVisibility.TARGETED) {
      return [];
    }

    return resolveCampaignRecipients(
      this.campaignMemberRepository,
      campaignId,
      recipientIds,
      {
        max: MAX_TARGETED_RECIPIENTS,
        tooManyMessage: `A targeted relationship cannot have more than ${MAX_TARGETED_RECIPIENTS} recipients.`,
        notMemberMessage:
          "All relationship recipients must be members of the campaign.",
      },
    );
  }

  private async validateEntityInCampaign(
    campaignId: string,
    entityId: string,
  ): Promise<void> {
    const entity = await this.entityRepository.findById(
      EntityId.fromString(entityId),
    );

    if (!entity) {
      throw new NotFoundError(`Entity with ID "${entityId}" not found.`);
    }

    if (entity.CampaignId !== campaignId) {
      throw new ValidationError("Entity does not belong to this campaign.");
    }
  }
}

// The GraphQL input declares every update field nullable (omitted means
// "leave unchanged"), so an explicit null reaches here for fields that have
// no null state. `dto.type?.trim() ?? current` survived it and then
// changeType(null) threw a TypeError — an opaque "Unexpected error" — and a
// null endpoint would have fallen back to the current id silently. Same rule
// as EntityService's guard of the same name.
const NON_NULLABLE_UPDATE_FIELDS = [
  "sourceEntityId",
  "targetEntityId",
  "type",
  "visibility",
  "recipientIds",
] as const;

function assertNoNullForRequiredFields(dto: UpdateRelationshipDto): void {
  const nulled = NON_NULLABLE_UPDATE_FIELDS.filter(
    (field) => (dto as unknown as Record<string, unknown>)[field] === null,
  );

  if (nulled.length > 0) {
    throw new ValidationError(
      `${nulled.join(", ")} cannot be null — omit a field to leave it unchanged.`,
    );
  }
}
