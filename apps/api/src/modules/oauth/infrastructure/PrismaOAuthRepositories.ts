import {
  ApiToken,
  ApiTokenId,
  ApiTokenScope,
  OAuthAuthorizationCode,
  OAuthAuthorizationCodeAlreadyUsedError,
  OAuthAuthorizationCodeId,
  OAuthAuthorizationCodeRepository,
  OAuthClient,
  OAuthClientId,
  OAuthClientRepository,
  UserId,
} from "@campaignos/domain";
import { prisma } from "@campaignos/database";
import type {
  OAuthAuthorizationCode as PrismaCode,
  OAuthClient as PrismaClient,
} from "@campaignos/database";
import { ApiTokenMapper } from "../../apiToken/infrastructure/ApiTokenMapper";
import { lockOwnerIfCurrent } from "../../apiToken/infrastructure/lockOwnerIfCurrent";

/**
 * Both repositories live in one file because they are two small halves of one
 * concern, and neither is ever used without the other: a code is meaningless
 * without the client it was issued to.
 */
function clientToDomain(record: PrismaClient): OAuthClient {
  return OAuthClient.rehydrate({
    id: OAuthClientId.fromString(record.id),
    clientName: record.clientName,
    redirectUris: record.redirectUris,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  });
}

function codeToDomain(record: PrismaCode): OAuthAuthorizationCode {
  return OAuthAuthorizationCode.rehydrate({
    id: OAuthAuthorizationCodeId.fromString(record.id),
    clientId: OAuthClientId.fromString(record.clientId),
    userId: UserId.fromString(record.userId),
    codeHash: record.codeHash,
    redirectUri: record.redirectUri,
    codeChallenge: record.codeChallenge,
    scope: record.scope as ApiTokenScope,
    campaignIds: record.campaignIds,
    resource: record.resource,
    expiresAt: record.expiresAt,
    consumedAt: record.consumedAt,
    issuedTokenId: record.issuedTokenId
      ? ApiTokenId.fromString(record.issuedTokenId)
      : null,
    createdAt: record.createdAt,
  });
}

export class PrismaOAuthClientRepository implements OAuthClientRepository {
  async findById(id: OAuthClientId): Promise<OAuthClient | null> {
    const record = await prisma.oAuthClient.findUnique({
      where: { id: id.toString() },
    });

    return record ? clientToDomain(record) : null;
  }

  async create(client: OAuthClient): Promise<void> {
    await prisma.oAuthClient.create({
      data: {
        id: client.Id.toString(),
        clientName: client.ClientName,
        redirectUris: [...client.RedirectUris],
        createdAt: client.CreatedAt,
        updatedAt: client.UpdatedAt,
      },
    });
  }
}

export class PrismaOAuthAuthorizationCodeRepository implements OAuthAuthorizationCodeRepository {
  async findByCodeHash(
    codeHash: string,
  ): Promise<OAuthAuthorizationCode | null> {
    const record = await prisma.oAuthAuthorizationCode.findUnique({
      where: { codeHash },
    });

    return record ? codeToDomain(record) : null;
  }

  async create(code: OAuthAuthorizationCode): Promise<void> {
    await prisma.oAuthAuthorizationCode.create({
      data: {
        id: code.Id.toString(),
        clientId: code.ClientId.toString(),
        userId: code.UserId.toString(),
        codeHash: code.CodeHash,
        redirectUri: code.RedirectUri,
        codeChallenge: code.CodeChallenge,
        scope: code.Scope,
        campaignIds: [...code.CampaignIds],
        resource: code.Resource,
        expiresAt: code.ExpiresAt,
        consumedAt: code.ConsumedAt,
        createdAt: code.CreatedAt,
      },
    });
  }

  /**
   * Consumption is the only update a code ever receives, and it is written
   * with `consumedAt: null` in the where clause so the database decides the
   * race rather than the application.
   *
   * Two token requests arriving with the same stolen code at the same moment
   * would both read an unconsumed row and both pass the aggregate's check;
   * only one can win this write. `updateMany` returns a count rather than
   * throwing, so the caller can tell "I consumed it" from "somebody else
   * already did" — the latter surfaces as the typed
   * OAuthAuthorizationCodeAlreadyUsedError.
   */
  async update(code: OAuthAuthorizationCode): Promise<void> {
    const result = await prisma.oAuthAuthorizationCode.updateMany({
      where: { id: code.Id.toString(), consumedAt: null },
      data: { consumedAt: code.ConsumedAt },
    });

    if (result.count === 0) {
      throw new OAuthAuthorizationCodeAlreadyUsedError();
    }
  }

  async redeem(
    code: OAuthAuthorizationCode,
    token: ApiToken,
    ownerSessionsValidFrom: Date,
  ): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      // First, so a reset or ban that bumped the owner mid-exchange either
      // refuses this redemption or revokes the token once it has committed.
      if (
        !(await lockOwnerIfCurrent(
          tx,
          code.UserId.toString(),
          ownerSessionsValidFrom,
        ))
      ) {
        return false;
      }

      // The same conditional consume as update(), so the database still
      // decides a race between two redemptions of one code.
      const result = await tx.oAuthAuthorizationCode.updateMany({
        where: { id: code.Id.toString(), consumedAt: null },
        data: {
          consumedAt: code.ConsumedAt,
          issuedTokenId: code.IssuedTokenId?.toString() ?? null,
        },
      });

      if (result.count === 0) {
        throw new OAuthAuthorizationCodeAlreadyUsedError();
      }

      await tx.apiToken.create({ data: ApiTokenMapper.toPersistence(token) });
      return true;
    });
  }

  async deleteExpired(before: Date): Promise<void> {
    await prisma.oAuthAuthorizationCode.deleteMany({
      where: { expiresAt: { lt: before } },
    });
  }
}
