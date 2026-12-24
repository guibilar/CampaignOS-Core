import {
  ApiToken,
  ApiTokenId,
  ApiTokenScope,
  OAuthClientId,
  UserId,
} from "@campaignos/domain";
import type { ApiToken as PrismaApiToken } from "@campaignos/database";

export class ApiTokenMapper {
  static toDomain(record: PrismaApiToken): ApiToken {
    return ApiToken.rehydrate({
      id: ApiTokenId.fromString(record.id),
      userId: UserId.fromString(record.userId),
      name: record.name,
      tokenHash: record.tokenHash,
      scope: record.scope as ApiTokenScope,
      campaignIds: record.campaignIds,
      expiresAt: record.expiresAt,
      lastUsedAt: record.lastUsedAt,
      revokedAt: record.revokedAt,
      clientId: record.clientId
        ? OAuthClientId.fromString(record.clientId)
        : null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }

  static toPersistence(token: ApiToken) {
    return {
      id: token.Id.toString(),
      userId: token.UserId.toString(),
      name: token.Name,
      tokenHash: token.TokenHash,
      scope: token.Scope,
      campaignIds: [...token.CampaignIds],
      expiresAt: token.ExpiresAt,
      lastUsedAt: token.LastUsedAt,
      revokedAt: token.RevokedAt,
      clientId: token.ClientId?.toString() ?? null,
      createdAt: token.CreatedAt,
      updatedAt: token.UpdatedAt,
    };
  }
}
