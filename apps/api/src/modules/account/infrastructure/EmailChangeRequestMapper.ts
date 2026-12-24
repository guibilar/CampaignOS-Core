import {
  EmailChangeRequest,
  EmailChangeRequestId,
  UserId,
} from "@campaignos/domain";
import {
  decryptEmail,
  encryptEmail,
  type EmailChangeRequest as PrismaEmailChangeRequest,
} from "@campaignos/database";

export class EmailChangeRequestMapper {
  static toDomain(record: PrismaEmailChangeRequest): EmailChangeRequest {
    return EmailChangeRequest.rehydrate({
      id: EmailChangeRequestId.fromString(record.id),
      userId: UserId.fromString(record.userId),
      newEmail: decryptEmail(record.newEmail),
      tokenHash: record.tokenHash,
      expiresAt: record.expiresAt,
      usedAt: record.usedAt,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  static toPersistence(request: EmailChangeRequest) {
    return {
      id: request.Id.toString(),
      userId: request.UserId.toString(),
      newEmail: encryptEmail(request.NewEmail),
      tokenHash: request.TokenHash,
      expiresAt: request.ExpiresAt,
      usedAt: request.UsedAt,
      createdAt: request.CreatedAt,
      updatedAt: request.UpdatedAt,
    };
  }
}
