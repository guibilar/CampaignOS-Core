import {
  PasswordResetToken,
  PasswordResetTokenId,
  UserId,
} from "@campaignos/domain";
import type { PasswordResetToken as PrismaPasswordResetToken } from "@campaignos/database";

export class PasswordResetTokenMapper {
  static toDomain(record: PrismaPasswordResetToken): PasswordResetToken {
    return PasswordResetToken.rehydrate({
      id: PasswordResetTokenId.fromString(record.id),
      userId: UserId.fromString(record.userId),
      tokenHash: record.tokenHash,
      expiresAt: record.expiresAt,
      usedAt: record.usedAt,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  static toPersistence(token: PasswordResetToken) {
    return {
      id: token.Id.toString(),
      userId: token.UserId.toString(),
      tokenHash: token.TokenHash,
      expiresAt: token.ExpiresAt,
      usedAt: token.UsedAt,
      createdAt: token.CreatedAt,
      updatedAt: token.UpdatedAt,
    };
  }
}
