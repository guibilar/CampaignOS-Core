import { ValidationError } from "../shared";
import type { UserId } from "../user";
import { RelationshipEndpoint } from "./RelationshipEndpoint";
import { RelationshipId } from "./RelationshipId";
import { RelationshipVisibility } from "./RelationshipVisibility";
import { assertOptionalText, assertTypeLabel } from "../shared/textRules";

export interface CreateRelationshipProps {
  campaignId: string;
  sourceEntityId: string;
  targetEntityId: string;
  type: string;
  description?: string | null;
  visibility?: RelationshipVisibility;
  recipientIds?: UserId[];
  concealedEndpoint?: RelationshipEndpoint | null;
}

export interface RehydrateRelationshipProps {
  id: RelationshipId;
  campaignId: string;
  sourceEntityId: string;
  targetEntityId: string;
  type: string;
  description: string | null;
  visibility: RelationshipVisibility;
  recipientIds: UserId[];
  concealedEndpoint: RelationshipEndpoint | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export class Relationship {
  private constructor(
    private readonly idValue: RelationshipId,
    private readonly campaignIdValue: string,
    // Not readonly: repoint() moves an edge onto a different pair of
    // entities. campaignId stays readonly — a relationship never crosses
    // campaigns, since both endpoints must belong to its own.
    private sourceEntityIdValue: string,
    private targetEntityIdValue: string,
    private typeValue: string,
    private descriptionValue: string | null,
    private visibilityValue: RelationshipVisibility,
    private recipientIdsValue: UserId[],
    private concealedEndpointValue: RelationshipEndpoint | null,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
    private deletedAtValue: Date | null,
  ) {
    this.validateNoSelfRelationship(sourceEntityIdValue, targetEntityIdValue);
    this.validateType(typeValue);
    this.validateDescription(descriptionValue);
    this.recipientIdsValue = this.normalizeRecipients(
      visibilityValue,
      recipientIdsValue,
    );
  }

  static create(props: CreateRelationshipProps): Relationship {
    return new Relationship(
      RelationshipId.create(),
      props.campaignId,
      props.sourceEntityId,
      props.targetEntityId,
      // Trimmed so "Ally " and "Ally" are one edge type, not two slots in the
      // (source, target, type) unique index.
      props.type.trim(),
      props.description ?? null,
      props.visibility ?? RelationshipVisibility.PUBLIC,
      props.recipientIds ?? [],
      props.concealedEndpoint ?? null,
      new Date(),
      new Date(),
      null,
    );
  }

  static rehydrate(props: RehydrateRelationshipProps): Relationship {
    // Same tolerance as Note.rehydrate: a TARGETED edge left with no
    // recipients is read as STORYTELLER instead of failing to load.
    const orphanedHandout =
      props.visibility === RelationshipVisibility.TARGETED &&
      props.recipientIds.length === 0;
    return new Relationship(
      props.id,
      props.campaignId,
      props.sourceEntityId,
      props.targetEntityId,
      props.type,
      props.description,
      orphanedHandout ? RelationshipVisibility.STORYTELLER : props.visibility,
      props.recipientIds,
      props.concealedEndpoint,
      props.createdAt,
      props.updatedAt,
      props.deletedAt,
    );
  }

  get Id(): RelationshipId {
    return this.idValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  get SourceEntityId(): string {
    return this.sourceEntityIdValue;
  }

  get TargetEntityId(): string {
    return this.targetEntityIdValue;
  }

  get Type(): string {
    return this.typeValue;
  }

  get Description(): string | null {
    return this.descriptionValue;
  }

  get Visibility(): RelationshipVisibility {
    return this.visibilityValue;
  }

  get RecipientIds(): UserId[] {
    return [...this.recipientIdsValue];
  }

  get ConcealedEndpoint(): RelationshipEndpoint | null {
    return this.concealedEndpointValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  get DeletedAt(): Date | null {
    return this.deletedAtValue;
  }

  changeType(type: string): void {
    this.validateType(type);

    this.typeValue = type.trim();
    this.updatedAtValue = new Date();
  }

  // Moves this edge onto a different pair of entities. KAN-41 originally made
  // the endpoints immutable and documented delete + recreate as the way to fix
  // a mis-picked one, but that throws away the description, visibility,
  // recipients and concealment authored alongside it — everything except the
  // two ids actually being corrected.
  //
  // Both ends are set together so the self-relationship invariant is checked
  // against the pair the caller intends, not against an intermediate state
  // where one end has moved and the other hasn't (swapping source and target
  // would trip on that ordering alone).
  //
  // The concealment follows the entity, not the position. concealedEndpoint
  // names a side, so swapping the ends while leaving it alone would blank the
  // other entity and reveal the one the Storyteller hid. When the concealed
  // entity is still one of the ends afterwards, the concealment moves with
  // it; when it has been repointed away entirely, the side stays concealed
  // (the conservative reading — nothing becomes visible by accident).
  repoint(sourceEntityId: string, targetEntityId: string): void {
    this.validateNoSelfRelationship(sourceEntityId, targetEntityId);

    const concealedEntityId =
      this.concealedEndpointValue === RelationshipEndpoint.SOURCE
        ? this.sourceEntityIdValue
        : this.concealedEndpointValue === RelationshipEndpoint.TARGET
          ? this.targetEntityIdValue
          : null;

    this.sourceEntityIdValue = sourceEntityId;
    this.targetEntityIdValue = targetEntityId;

    if (concealedEntityId !== null) {
      if (concealedEntityId === sourceEntityId) {
        this.concealedEndpointValue = RelationshipEndpoint.SOURCE;
      } else if (concealedEntityId === targetEntityId) {
        this.concealedEndpointValue = RelationshipEndpoint.TARGET;
      }
    }

    this.updatedAtValue = new Date();
  }

  changeDescription(description: string | null): void {
    this.validateDescription(description);

    this.descriptionValue = description;
    this.updatedAtValue = new Date();
  }

  changeVisibility(
    visibility: RelationshipVisibility,
    recipientIds: UserId[] = [],
  ): void {
    this.recipientIdsValue = this.normalizeRecipients(visibility, recipientIds);
    this.visibilityValue = visibility;
    this.updatedAtValue = new Date();
  }

  // `null` reveals both endpoints again — the reveal mechanic is just
  // setting this back to null, not repointing source/target.
  changeConcealedEndpoint(endpoint: RelationshipEndpoint | null): void {
    this.concealedEndpointValue = endpoint;
    this.updatedAtValue = new Date();
  }

  delete(): void {
    if (this.deletedAtValue !== null) {
      return;
    }

    this.deletedAtValue = new Date();
    this.updatedAtValue = this.deletedAtValue;
  }

  restore(): void {
    this.deletedAtValue = null;
    this.updatedAtValue = new Date();
  }

  isDeleted(): boolean {
    return this.deletedAtValue !== null;
  }

  private validateNoSelfRelationship(
    sourceEntityId: string,
    targetEntityId: string,
  ): void {
    if (sourceEntityId === targetEntityId) {
      throw new ValidationError(
        "Relationship source and target cannot be the same entity.",
      );
    }
  }

  private validateType(type: string): void {
    assertTypeLabel(type, "Relationship type");
  }

  // Mirrors Note.normalizeRecipients: recipients are meaningless outside
  // TARGETED, and a TARGETED relationship nobody can see is a mistake, not
  // a stricter secret.
  private normalizeRecipients(
    visibility: RelationshipVisibility,
    recipientIds: UserId[],
  ): UserId[] {
    const deduped = [
      ...new Map(recipientIds.map((id) => [id.toString(), id])).values(),
    ];

    if (visibility === RelationshipVisibility.TARGETED) {
      if (deduped.length === 0) {
        throw new ValidationError(
          "A targeted relationship needs at least one recipient.",
        );
      }

      return deduped;
    }

    return [];
  }

  private validateDescription(description: string | null): void {
    assertOptionalText(description, "Relationship description");
  }
}
