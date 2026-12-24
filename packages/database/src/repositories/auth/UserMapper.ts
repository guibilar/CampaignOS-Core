import { User, UserId, UserRole } from "@campaignos/domain";
import type { User as PrismaUser } from "../../generated/prisma/client";
import {
  decryptEmail,
  encryptEmail,
  hashEmailForLookup,
} from "../../crypto/emailCrypto";

export class UserMapper {
  static toDomain(record: PrismaUser): User {
    return User.rehydrate({
      id: UserId.fromString(record.id),
      email: decryptEmail(record.email),
      password: record.password,
      campaignOsNumber: record.campaignOsNumber,
      role: record.role as UserRole,
      displayName: record.displayName,
      avatarUrl: record.avatarUrl,
      bannedAt: record.bannedAt,
      failedLoginAttempts: record.failedLoginAttempts,
      lockedUntil: record.lockedUntil,
      lastLoginAt: record.lastLoginAt,
      deletedAt: record.deletedAt,
      sessionsValidFrom: record.sessionsValidFrom,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      failedReauthAttempts: record.failedReauthAttempts,
      reauthLockedUntil: record.reauthLockedUntil,
    });
  }

  static toPersistence(entity: User) {
    return {
      id: entity.Id.toString(),
      email: encryptEmail(entity.Email),
      emailHash: hashEmailForLookup(entity.Email),
      password: entity.Password,
      campaignOsNumber: entity.CampaignOsNumber,
      role: entity.Role,
      displayName: entity.DisplayName,
      avatarUrl: entity.AvatarUrl,
      bannedAt: entity.BannedAt,
      failedLoginAttempts: entity.FailedLoginAttempts,
      lockedUntil: entity.LockedUntil,
      lastLoginAt: entity.LastLoginAt,
      deletedAt: entity.DeletedAt,
      sessionsValidFrom: entity.SessionsValidFrom,
    };
  }
}
