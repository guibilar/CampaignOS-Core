import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ApiToken, OAuthClient, User, UserId } from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";

import { PrismaApiTokenRepository } from "./PrismaApiTokenRepository";
import { PrismaOAuthClientRepository } from "../../oauth/infrastructure/PrismaOAuthRepositories";

const repository = new PrismaApiTokenRepository();
const clients = new PrismaOAuthClientRepository();
const createdUserIds: string[] = [];
const createdClientIds: string[] = [];

async function createUserId(): Promise<UserId> {
  const rawEmail = `test-user-${randomUUID()}@example.com`;
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      email: encryptEmail(rawEmail),
      emailHash: hashEmailForLookup(rawEmail),
      password: "hashed-password-placeholder",
      campaignOsNumber: User.generateCampaignOsNumber(),
      displayName: "test-user",
    },
  });
  createdUserIds.push(user.id);
  return UserId.fromString(user.id);
}

async function createClient(): Promise<OAuthClient> {
  const client = OAuthClient.create({
    clientName: "Test client",
    redirectUris: ["https://client.example/callback"],
  });
  await clients.create(client);
  createdClientIds.push(client.Id.toString());
  return client;
}

async function mint(
  userId: UserId,
  props: { client?: OAuthClient; name?: string } = {},
): Promise<ApiToken> {
  const token = ApiToken.create({
    userId,
    name: props.name ?? "token",
    tokenHash: randomUUID(),
    scope: "READ_ONLY",
    clientId: props.client?.Id ?? null,
  });
  await repository.create(token);
  return token;
}

afterEach(async () => {
  await prisma.apiToken.deleteMany({
    where: { userId: { in: createdUserIds } },
  });
  await prisma.oAuthClient.deleteMany({
    where: { id: { in: createdClientIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  createdUserIds.length = 0;
  createdClientIds.length = 0;
});

describe("PrismaApiTokenRepository.listLiveByUser", () => {
  // Revoked and expired rows used to share the bounded list with live ones,
  // so enough dead history pushed working tokens out of the owner's view.
  it("lists only unrevoked, unexpired tokens", async () => {
    const userId = await createUserId();
    const live = await mint(userId, { name: "live" });
    const revoked = await mint(userId, { name: "revoked" });
    revoked.revoke();
    await repository.update(revoked);
    const expired = await mint(userId, { name: "expired" });
    await prisma.apiToken.update({
      where: { id: expired.Id.toString() },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const listing = await repository.listLiveByUser(userId, new Date(), 10);

    expect(listing.tokens.map((t) => t.Id.toString())).toEqual([
      live.Id.toString(),
    ]);
    expect(listing.truncated).toBe(false);
  });

  it("says so when more live tokens exist than the limit", async () => {
    const userId = await createUserId();
    for (let i = 0; i < 3; i += 1) await mint(userId);

    const listing = await repository.listLiveByUser(userId, new Date(), 2);

    expect(listing.tokens).toHaveLength(2);
    expect(listing.truncated).toBe(true);
  });
});

describe("PrismaApiTokenRepository.revokeAllForClient", () => {
  it("revokes every live token of that client and nothing else", async () => {
    const userId = await createUserId();
    const otherUserId = await createUserId();
    const client = await createClient();
    const otherClient = await createClient();
    await mint(userId, { client });
    await mint(userId, { client });
    const pat = await mint(userId);
    const otherClientToken = await mint(userId, { client: otherClient });
    const otherUsersToken = await mint(otherUserId, { client });

    const count = await repository.revokeAllForClient(
      userId,
      client.Id,
      new Date(),
    );

    expect(count).toBe(2);
    const remaining = await repository.listLiveByUser(userId, new Date(), 10);
    expect(remaining.tokens.map((t) => t.Id.toString()).sort()).toEqual(
      [pat.Id.toString(), otherClientToken.Id.toString()].sort(),
    );
    expect(
      (await repository.findById(otherUsersToken.Id))?.RevokedAt,
    ).toBeNull();
  });
});

describe("PrismaApiTokenRepository.createForCurrentOwner", () => {
  async function stampOf(userId: UserId): Promise<Date> {
    const row = await prisma.user.findUniqueOrThrow({
      where: { id: userId.toString() },
      select: { sessionsValidFrom: true },
    });
    return row.sessionsValidFrom;
  }

  function token(userId: UserId): ApiToken {
    return ApiToken.create({
      userId,
      name: "token",
      tokenHash: randomUUID(),
      scope: "READ_ONLY",
    });
  }

  it("inserts while the owner is unchanged", async () => {
    const userId = await createUserId();
    const minted = token(userId);

    await expect(
      repository.createForCurrentOwner(minted, await stampOf(userId)),
    ).resolves.toBe(true);
    expect(await repository.findById(minted.Id)).not.toBeNull();
  });

  it("refuses a banned owner or a moved sessionsValidFrom", async () => {
    const userId = await createUserId();
    const stamp = await stampOf(userId);

    await prisma.user.update({
      where: { id: userId.toString() },
      data: { sessionsValidFrom: new Date(stamp.getTime() + 1000) },
    });
    const afterReset = token(userId);
    await expect(
      repository.createForCurrentOwner(afterReset, stamp),
    ).resolves.toBe(false);

    const fresh = await stampOf(userId);
    await prisma.user.update({
      where: { id: userId.toString() },
      data: { bannedAt: new Date() },
    });
    const afterBan = token(userId);
    await expect(
      repository.createForCurrentOwner(afterBan, fresh),
    ).resolves.toBe(false);

    expect(await repository.findById(afterReset.Id)).toBeNull();
    expect(await repository.findById(afterBan.Id)).toBeNull();
  });

  // The race itself: a reset has bumped sessionsValidFrom but not committed
  // (and so not yet revoked anything) when the mint runs. The mint must wait
  // on the row and then refuse, rather than slip in a token the reset's
  // revocation would already have run past.
  it("waits on an in-flight reset and then refuses", async () => {
    const userId = await createUserId();
    const stamp = await stampOf(userId);

    let releaseReset!: () => void;
    const resetHeld = new Promise<void>((resolve) => {
      releaseReset = resolve;
    });
    let bumped!: () => void;
    const resetBumped = new Promise<void>((resolve) => {
      bumped = resolve;
    });
    const reset = prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId.toString() },
        data: { sessionsValidFrom: new Date(stamp.getTime() + 1000) },
      });
      bumped();
      await resetHeld;
    });

    await resetBumped;
    const minted = token(userId);
    const mint = repository.createForCurrentOwner(minted, stamp);
    // Give the mint time to reach (and block on) the row lock.
    await new Promise((resolve) => setTimeout(resolve, 200));
    releaseReset();
    await reset;

    await expect(mint).resolves.toBe(false);
    expect(await repository.findById(minted.Id)).toBeNull();
  });
});
