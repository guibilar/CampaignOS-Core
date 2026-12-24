import {
  CampaignId,
  CampaignRepository,
  Entity,
  EntityId,
  EntityRepository,
  ForbiddenError,
  NotFoundError,
  SheetChangeRequest,
  SheetChangeRequestRepository,
  SheetChangeRequestStatus,
  ValidationError,
} from "@campaignos/domain";
import type { EntityFieldValue } from "@campaignos/plugin-sdk";
import { EntityService } from "../../entities/application/EntityService";

export class SheetChangeRequestService {
  constructor(
    private readonly repository: SheetChangeRequestRepository,
    private readonly entityRepository: EntityRepository,
    private readonly campaignRepository: CampaignRepository,
    private readonly entityService: EntityService,
  ) {}

  private async requireEntity(entityId: string): Promise<Entity> {
    const entity = await this.entityRepository.findById(
      EntityId.fromString(entityId),
    );

    if (!entity) {
      throw new NotFoundError("Entity not found.");
    }

    return entity;
  }

  /**
   * A player-owner proposes a new sheet for their PC. Only meaningful while
   * the campaign's requireSheetApproval is on — with it off the client saves
   * through updateEntity directly, so a submit here is a caller error worth
   * naming rather than silently applying.
   *
   * Validated against the entity's *current* schema at submit time so the
   * player hears about a bad value immediately, and again at approve time
   * (approve applies through EntityService.updateEntity) since the entity
   * may have changed in between.
   *
   * One live PENDING request per entity: a resubmission supersedes the
   * existing proposal in place (see SheetChangeRequest.supersedeProposal and
   * the partial unique index backing it).
   */
  async submit(
    entityId: string,
    proposedExtensionValues: Record<string, EntityFieldValue>,
    requesterUserId: string,
  ): Promise<SheetChangeRequest> {
    const entity = await this.requireEntity(entityId);

    // The owning player, still a PLAYER: a player demoted to OBSERVER keeps
    // the ownership link but not the right to change the sheet.
    try {
      await this.entityService.requireCharacterOwner(entity, requesterUserId);
    } catch (error) {
      if (!(error instanceof ForbiddenError)) {
        throw error;
      }
      throw new ForbiddenError(
        "Only the owning player may propose changes to this character's sheet.",
      );
    }

    const campaign = await this.campaignRepository.findById(
      CampaignId.fromString(entity.CampaignId),
    );

    if (!campaign?.RequireSheetApproval) {
      throw new ValidationError(
        "This campaign does not require sheet approval — save the sheet directly.",
      );
    }

    this.entityService.validateSheetValues(
      entity,
      proposedExtensionValues,
      campaign.SystemId,
    );

    const pending = await this.repository.findPendingByEntity(entityId);

    if (pending) {
      if (pending.RequesterUserId !== requesterUserId) {
        // Unreachable while ownership is single-user (the pending row's
        // requester was the owner when it was created), but ownership can be
        // relinked by a writer — a new owner shouldn't silently amend the
        // old owner's proposal.
        throw new ForbiddenError(
          "Another player's change request is already pending for this character.",
        );
      }

      const loadedAt = pending.UpdatedAt;
      pending.supersedeProposal(proposedExtensionValues);
      const written = await this.repository.updateIfUnchanged(pending, {
        status: SheetChangeRequestStatus.PENDING,
        updatedAt: loadedAt,
      });

      if (!written) {
        throw new ValidationError(
          "Your change request was just reviewed or updated. Reload the sheet and submit again.",
        );
      }

      return pending;
    }

    const request = SheetChangeRequest.create({
      campaignId: entity.CampaignId,
      entityId,
      requesterUserId,
      proposedExtensionValues,
    });

    await this.repository.create(request);

    return request;
  }

  /**
   * Applies the proposal through EntityService.updateEntity — the same full
   * re-validation any writer's sheet save gets, against the entity as it is
   * NOW (the type may have changed since submit, a createOnly answer may
   * conflict).
   *
   * The claim on the request and the write it approves are one transaction
   * (EntityRepository.update's `approve` sheet write): the request must
   * still be the PENDING row this reviewer loaded, and it flips to APPROVED
   * with the write. It used to be claimed first and applied after, so a
   * writer's edit could land in between — the request no longer PENDING, the
   * lock gone — and the approval then overwrote it; and a failed apply had
   * to be rolled back by hand. Now a failure leaves the request PENDING, and
   * reject stays the way out.
   */
  async approve(
    requestId: string,
    reviewerUserId: string,
    seenUpdatedAt?: Date,
  ): Promise<SheetChangeRequest> {
    const request = await this.requireRequest(requestId);
    assertReviewerSawCurrent(request, seenUpdatedAt);

    if (!request.isPending()) {
      throw new ValidationError(
        "Only a pending sheet change request can be approved.",
      );
    }

    // The proposal is only as good as the right to make it. A requester who
    // has since left, been moved off PLAYER or lost the character can't
    // propose for it any more, and approving their stale proposal would
    // apply it wholesale on their behalf.
    const entity = await this.requireEntity(request.EntityId);
    try {
      await this.entityService.requireCharacterOwner(
        entity,
        request.RequesterUserId,
      );
    } catch (error) {
      if (!(error instanceof ForbiddenError)) {
        throw error;
      }
      throw new ValidationError(
        "The player who filed this request can no longer change this character's sheet — reject it instead.",
      );
    }

    const expectedUpdatedAt = request.UpdatedAt;
    request.approve(reviewerUserId);

    await this.entityService.updateEntity(
      {
        id: request.EntityId,
        extensionValues: request.ProposedExtensionValues,
      },
      {
        applyingSheetChangeRequest: {
          kind: "approve",
          requestId: request.Id.toString(),
          expectedUpdatedAt,
          reviewerUserId,
          reviewedAt: request.ReviewedAt ?? new Date(),
          updatedAt: request.UpdatedAt,
        },
      },
    );

    return request;
  }

  async reject(
    requestId: string,
    reviewerUserId: string,
    seenUpdatedAt?: Date,
  ): Promise<SheetChangeRequest> {
    const request = await this.requireRequest(requestId);
    assertReviewerSawCurrent(request, seenUpdatedAt);
    const loadedAt = request.UpdatedAt;

    request.reject(reviewerUserId);
    // Same compare-and-set as approve: rejecting must not decide a proposal
    // the reviewer never saw, nor overwrite a concurrent approve.
    const written = await this.repository.updateIfUnchanged(request, {
      status: SheetChangeRequestStatus.PENDING,
      updatedAt: loadedAt,
    });

    if (!written) {
      throw changedUnderReview();
    }

    return request;
  }

  async getRequest(requestId: string): Promise<SheetChangeRequest> {
    return this.requireRequest(requestId);
  }

  async listForCampaign(
    campaignId: string,
    status?: SheetChangeRequestStatus,
  ): Promise<SheetChangeRequest[]> {
    return this.repository.findByCampaign(campaignId, status);
  }

  async getPendingForEntity(
    entityId: string,
  ): Promise<SheetChangeRequest | null> {
    return this.repository.findPendingByEntity(entityId);
  }

  private async requireRequest(requestId: string): Promise<SheetChangeRequest> {
    const request = await this.repository.findById(requestId);

    if (!request) {
      throw new NotFoundError("Sheet change request not found.");
    }

    return request;
  }
}

/**
 * A resubmission replaces a pending proposal in place, under the same id, so
 * the server-side compare-and-set alone (against the row as this request
 * loaded it) can't tell a reviewer who read proposal A from one who read B:
 * a player resubmitting between the reviewer reading the card and clicking
 * Approve got B applied wholesale. The client says which version it showed;
 * a mismatch is refused so the reviewer looks at the new one first.
 * Optional, so an older client keeps working with the weaker check.
 */
function assertReviewerSawCurrent(
  request: SheetChangeRequest,
  seenUpdatedAt: Date | undefined,
): void {
  if (
    seenUpdatedAt !== undefined &&
    seenUpdatedAt.getTime() !== request.UpdatedAt.getTime()
  ) {
    throw new ValidationError(
      "The player changed this request after you opened it. Review the updated proposal and decide again.",
    );
  }
}

function changedUnderReview(): ValidationError {
  return new ValidationError(
    "This sheet change request changed while you were reviewing it. Reload it and review again.",
  );
}
