import type { EntityExtensionValues } from "../entity";
import { ValidationError } from "../shared";
import { SheetChangeRequestId } from "./SheetChangeRequestId";
import { SheetChangeRequestStatus } from "./SheetChangeRequestStatus";

// A player-owner's proposed sheet change awaiting a writer role's review —
// only created while the campaign's requireSheetApproval is on. Holds the
// full proposed extensionValues blob, not a diff: sheets post their whole
// field map on every save (see CharacterSheetSlotProps.onSave), so the
// proposal is "the sheet as the player wants it". Applying it on approval
// is EntityService's job — it is the side that can re-validate against the
// entity's current plugin schema; this aggregate only guards its own
// PENDING → APPROVED/REJECTED state machine and the blob's shape, the same
// split Entity.validateExtensionValues documents.

export interface CreateSheetChangeRequestProps {
  campaignId: string;
  entityId: string;
  requesterUserId: string;
  proposedExtensionValues: EntityExtensionValues;
}

export interface RehydrateSheetChangeRequestProps {
  id: SheetChangeRequestId;
  campaignId: string;
  entityId: string;
  requesterUserId: string;
  proposedExtensionValues: EntityExtensionValues;
  status: SheetChangeRequestStatus;
  reviewerUserId: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export class SheetChangeRequest {
  private constructor(
    private readonly idValue: SheetChangeRequestId,
    private readonly campaignIdValue: string,
    private readonly entityIdValue: string,
    private readonly requesterUserIdValue: string,
    private proposedExtensionValuesValue: EntityExtensionValues,
    private statusValue: SheetChangeRequestStatus,
    private reviewerUserIdValue: string | null,
    private reviewedAtValue: Date | null,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {
    SheetChangeRequest.validateProposedExtensionValues(
      proposedExtensionValuesValue,
    );
  }

  static create(props: CreateSheetChangeRequestProps): SheetChangeRequest {
    // Before the copy below, which turns anything into a plain object.
    SheetChangeRequest.validateProposedExtensionValues(
      props.proposedExtensionValues,
    );

    return new SheetChangeRequest(
      SheetChangeRequestId.create(),
      props.campaignId,
      props.entityId,
      props.requesterUserId,
      { ...props.proposedExtensionValues },
      SheetChangeRequestStatus.PENDING,
      null,
      null,
      new Date(),
      new Date(),
    );
  }

  static rehydrate(
    props: RehydrateSheetChangeRequestProps,
  ): SheetChangeRequest {
    return new SheetChangeRequest(
      props.id,
      props.campaignId,
      props.entityId,
      props.requesterUserId,
      props.proposedExtensionValues,
      props.status,
      props.reviewerUserId,
      props.reviewedAt,
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): SheetChangeRequestId {
    return this.idValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  get EntityId(): string {
    return this.entityIdValue;
  }

  get RequesterUserId(): string {
    return this.requesterUserIdValue;
  }

  get ProposedExtensionValues(): EntityExtensionValues {
    return { ...this.proposedExtensionValuesValue };
  }

  get Status(): SheetChangeRequestStatus {
    return this.statusValue;
  }

  get ReviewerUserId(): string | null {
    return this.reviewerUserIdValue;
  }

  get ReviewedAt(): Date | null {
    return this.reviewedAtValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  isPending(): boolean {
    return this.statusValue === SheetChangeRequestStatus.PENDING;
  }

  /**
   * Resubmission: replaces the proposal on this still-PENDING row instead of
   * stacking a queue — one live request per entity (backed by the partial
   * unique index), mirroring CampaignInvite.reissue.
   */
  supersedeProposal(proposedExtensionValues: EntityExtensionValues): void {
    if (!this.isPending()) {
      throw new ValidationError(
        "Only a pending sheet change request can be resubmitted.",
      );
    }

    SheetChangeRequest.validateProposedExtensionValues(proposedExtensionValues);
    this.proposedExtensionValuesValue = { ...proposedExtensionValues };
    this.updatedAtValue = new Date();
  }

  approve(reviewerUserId: string): void {
    this.review(SheetChangeRequestStatus.APPROVED, reviewerUserId);
  }

  reject(reviewerUserId: string): void {
    this.review(SheetChangeRequestStatus.REJECTED, reviewerUserId);
  }

  private review(
    status: SheetChangeRequestStatus,
    reviewerUserId: string,
  ): void {
    if (!this.isPending()) {
      throw new ValidationError(
        "Only a pending sheet change request can be reviewed.",
      );
    }

    this.statusValue = status;
    this.reviewerUserIdValue = reviewerUserId;
    this.reviewedAtValue = new Date();
    this.updatedAtValue = new Date();
  }

  // Shape-only, mirroring Entity.validateExtensionValues (and for the same
  // reason: this package can't know any plugin's schema).
  private static validateProposedExtensionValues(
    values: EntityExtensionValues,
  ): void {
    if (
      values === null ||
      typeof values !== "object" ||
      Array.isArray(values)
    ) {
      throw new ValidationError(
        "Proposed extensionValues must be a plain object.",
      );
    }

    for (const [key, value] of Object.entries(values)) {
      if (
        value !== null &&
        typeof value !== "string" &&
        typeof value !== "number" &&
        typeof value !== "boolean"
      ) {
        throw new ValidationError(
          `Proposed extensionValues.${key} must be a string, number, boolean, or null.`,
        );
      }
    }
  }
}
