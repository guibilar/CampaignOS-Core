import {
  EntityExtensionValues,
  SheetChangeRequest,
  SheetChangeRequestId,
  SheetChangeRequestStatus,
} from "@campaignos/domain";
import type {
  Prisma,
  SheetChangeRequest as PrismaSheetChangeRequest,
} from "@campaignos/database";

export class SheetChangeRequestMapper {
  static toDomain(record: PrismaSheetChangeRequest): SheetChangeRequest {
    return SheetChangeRequest.rehydrate({
      id: SheetChangeRequestId.fromString(record.id),
      campaignId: record.campaignId,
      entityId: record.entityId,
      requesterUserId: record.requesterUserId,
      proposedExtensionValues:
        record.proposedExtensionValues as unknown as EntityExtensionValues,
      status: record.status as SheetChangeRequestStatus,
      reviewerUserId: record.reviewerUserId,
      reviewedAt: record.reviewedAt,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  static toPersistence(request: SheetChangeRequest) {
    return {
      id: request.Id.toString(),
      campaignId: request.CampaignId,
      entityId: request.EntityId,
      requesterUserId: request.RequesterUserId,
      proposedExtensionValues:
        request.ProposedExtensionValues as unknown as Prisma.InputJsonValue,
      status: request.Status,
      reviewerUserId: request.ReviewerUserId,
      reviewedAt: request.ReviewedAt,
      createdAt: request.CreatedAt,
      updatedAt: request.UpdatedAt,
    };
  }
}
