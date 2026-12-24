import {
  Relationship,
  RelationshipEndpoint,
  RelationshipId,
  RelationshipVisibility,
  UserId,
} from "@campaignos/domain";
import { PersistedSnapshots } from "@campaignos/database";
import type {
  Relationship as PrismaRelationship,
  RelationshipRecipient as PrismaRelationshipRecipient,
} from "@campaignos/database";

export type RelationshipRecord = PrismaRelationship & {
  recipients: PrismaRelationshipRecipient[];
};

export class RelationshipMapper {
  /** See PersistedSnapshots: lets an update write only what it changed. */
  static readonly snapshots = new PersistedSnapshots<Relationship>();

  static toDomain(record: RelationshipRecord): Relationship {
    const relationship = Relationship.rehydrate({
      id: RelationshipId.fromString(record.id),
      campaignId: record.campaignId,
      sourceEntityId: record.sourceEntityId,
      targetEntityId: record.targetEntityId,
      type: record.type,
      description: record.description,
      visibility: record.visibility as RelationshipVisibility,
      recipientIds: record.recipients.map((recipient) =>
        UserId.fromString(recipient.userId),
      ),
      concealedEndpoint:
        record.concealedEndpoint as RelationshipEndpoint | null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      deletedAt: record.deletedAt,
    });
    return RelationshipMapper.snapshots.remember(
      relationship,
      RelationshipMapper.toUpdatableColumns(relationship),
    );
  }

  /**
   * Columns one domain rule spans, written together whenever any of them
   * changes (see PersistedSnapshots.changed): recipients exist exactly when
   * the edge is TARGETED, and the two endpoints must differ. Two requests
   * repointing opposite ends to the same entity each passed the
   * self-relationship check against their own read; writing each one's
   * changed end alone stored an edge from X to X.
   */
  static readonly writeGroups = [
    ["visibility", "recipients"],
    ["sourceEntityId", "targetEntityId"],
  ] as const;

  /**
   * What an update may write, plus the recipient list under a virtual key so
   * a change to it is detected the same way. Never the identity, the creation
   * stamp or `deletedAt`.
   */
  static toUpdatableColumns(relationship: Relationship) {
    return {
      sourceEntityId: relationship.SourceEntityId,
      targetEntityId: relationship.TargetEntityId,
      type: relationship.Type,
      description: relationship.Description,
      visibility: relationship.Visibility,
      concealedEndpoint: relationship.ConcealedEndpoint,
      recipients: relationship.RecipientIds.map((id) => id.toString()).sort(),
    };
  }

  static toPersistence(relationship: Relationship) {
    return {
      id: relationship.Id.toString(),
      campaignId: relationship.CampaignId,
      sourceEntityId: relationship.SourceEntityId,
      targetEntityId: relationship.TargetEntityId,
      type: relationship.Type,
      description: relationship.Description,
      visibility: relationship.Visibility,
      concealedEndpoint: relationship.ConcealedEndpoint,
      createdAt: relationship.CreatedAt,
      updatedAt: relationship.UpdatedAt,
      deletedAt: relationship.DeletedAt,
    };
  }

  static toRecipientCreates(relationship: Relationship) {
    return relationship.RecipientIds.map((userId) => ({
      userId: userId.toString(),
    }));
  }
}
