import {
  ApiToken,
  ApiTokenId,
  ApiTokenListing,
  ApiTokenRepository,
  NotFoundError,
  OAuthClientId,
  UserId,
} from "@campaignos/domain";
import { prisma } from "@campaignos/database";
import { ApiTokenMapper } from "./ApiTokenMapper";
import { lockOwnerIfCurrent } from "./lockOwnerIfCurrent";

export class PrismaApiTokenRepository implements ApiTokenRepository {
  async findById(id: ApiTokenId): Promise<ApiToken | null> {
    const record = await prisma.apiToken.findUnique({
      where: { id: id.toString() },
    });

    return record ? ApiTokenMapper.toDomain(record) : null;
  }

  async findByTokenHash(tokenHash: string): Promise<ApiToken | null> {
    const record = await prisma.apiToken.findUnique({ where: { tokenHash } });

    return record ? ApiTokenMapper.toDomain(record) : null;
  }

  async listLiveByUser(
    userId: UserId,
    now: Date,
    limit: number,
  ): Promise<ApiTokenListing> {
    // One row past the limit is what makes `truncated` an answer rather than
    // a guess; `id` breaks createdAt ties so the order is total.
    const records = await prisma.apiToken.findMany({
      where: {
        userId: userId.toString(),
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });

    return {
      tokens: records.slice(0, limit).map(ApiTokenMapper.toDomain),
      truncated: records.length > limit,
    };
  }

  async revokeAllForClient(
    userId: UserId,
    clientId: OAuthClientId,
    revokedAt: Date,
  ): Promise<number> {
    // Same shape and reasoning as revokeAllForUser, narrowed to one client.
    const { count } = await prisma.apiToken.updateMany({
      where: {
        userId: userId.toString(),
        clientId: clientId.toString(),
        revokedAt: null,
      },
      data: { revokedAt },
    });

    return count;
  }

  async revokeAllForUser(userId: UserId, revokedAt: Date): Promise<number> {
    // updateMany rather than read-then-write per row: this runs on the
    // recovery path, where the only thing that matters is that no live token
    // survives it, and a row revoked concurrently is simply not matched.
    const { count } = await prisma.apiToken.updateMany({
      where: { userId: userId.toString(), revokedAt: null },
      data: { revokedAt },
    });

    return count;
  }

  async create(token: ApiToken): Promise<void> {
    await prisma.apiToken.create({ data: ApiTokenMapper.toPersistence(token) });
  }

  async createForCurrentOwner(
    token: ApiToken,
    ownerSessionsValidFrom: Date,
  ): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      if (
        !(await lockOwnerIfCurrent(
          tx,
          token.UserId.toString(),
          ownerSessionsValidFrom,
        ))
      ) {
        return false;
      }
      await tx.apiToken.create({ data: ApiTokenMapper.toPersistence(token) });
      return true;
    });
  }

  async update(token: ApiToken): Promise<void> {
    // updateMany + count: a token deleted mid-request is a NotFoundError,
    // not Prisma's P2025 as an opaque 500.
    const { id, ...data } = ApiTokenMapper.toPersistence(token);
    const { count } = await prisma.apiToken.updateMany({ where: { id }, data });
    if (count === 0) {
      throw new NotFoundError("API token not found.");
    }
  }

  /**
   * A targeted single-column write rather than update() with a rehydrated
   * aggregate, for two reasons: it runs on every authenticated request, and
   * writing the whole row back would let a request that started before a
   * revoke() finish by clobbering revokedAt back to null.
   */
  async touchLastUsedAt(id: ApiTokenId, usedAt: Date): Promise<void> {
    // updateMany: a token deleted while the request was in flight has no
    // row to touch, and that is not an error worth failing the request on.
    await prisma.apiToken.updateMany({
      where: { id: id.toString() },
      data: { lastUsedAt: usedAt },
    });
  }
}
