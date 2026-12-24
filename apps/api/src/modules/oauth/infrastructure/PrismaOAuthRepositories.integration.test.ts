import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  ApiToken,
  OAuthAuthorizationCode,
  OAuthAuthorizationCodeAlreadyUsedError,
  OAuthClient,
  User,
  UserId,
} from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";
import {
  PrismaOAuthAuthorizationCodeRepository,
  PrismaOAuthClientRepository,
} from "./PrismaOAuthRepositories";

const clients = new PrismaOAuthClientRepository();
const codes = new PrismaOAuthAuthorizationCodeRepository();
const createdClientIds: string[] = [];
const createdUserIds: string[] = [];

async function createUserId(): Promise<string> {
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
  return user.id;
}

afterEach(async () => {
  await prisma.apiToken.deleteMany({
    where: { clientId: { in: createdClientIds } },
  });
  await prisma.oAuthAuthorizationCode.deleteMany({
    where: { clientId: { in: createdClientIds } },
  });
  await prisma.oAuthClient.deleteMany({
    where: { id: { in: createdClientIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  createdClientIds.length = 0;
  createdUserIds.length = 0;
});

describe("PrismaOAuthAuthorizationCodeRepository.update", () => {
  // Two token requests with the same code both load an unconsumed copy; only
  // one conditional write can win. The loser must get a typed error the
  // caller can map to invalid_grant, not a bare Error.
  it("throws a typed error when the code was already consumed", async () => {
    const client = OAuthClient.create({
      clientName: "Test client",
      redirectUris: ["https://client.example/callback"],
    });
    await clients.create(client);
    createdClientIds.push(client.Id.toString());

    const code = OAuthAuthorizationCode.create({
      clientId: client.Id,
      userId: UserId.fromString(await createUserId()),
      codeHash: randomUUID(),
      redirectUri: "https://client.example/callback",
      codeChallenge: "challenge",
      codeChallengeMethod: "S256",
      scope: "READ_ONLY",
      resource: "https://campaignos.example/mcp",
    });
    await codes.create(code);

    const winner = await codes.findByCodeHash(code.CodeHash);
    const loser = await codes.findByCodeHash(code.CodeHash);
    winner!.consume();
    loser!.consume();

    await codes.update(winner!);
    await expect(codes.update(loser!)).rejects.toBeInstanceOf(
      OAuthAuthorizationCodeAlreadyUsedError,
    );
  });
});

describe("PrismaOAuthAuthorizationCodeRepository.redeem", () => {
  // The consume names the token and the token row is written in the same
  // transaction, so a replay can always find what to revoke — and a lost
  // race writes no token at all.
  it("records the issued token on the code and refuses a second redemption", async () => {
    const client = OAuthClient.create({
      clientName: "Test client",
      redirectUris: ["https://client.example/callback"],
    });
    await clients.create(client);
    createdClientIds.push(client.Id.toString());
    const userId = UserId.fromString(await createUserId());

    const code = OAuthAuthorizationCode.create({
      clientId: client.Id,
      userId,
      codeHash: randomUUID(),
      redirectUri: "https://client.example/callback",
      codeChallenge: "challenge",
      codeChallengeMethod: "S256",
      scope: "READ_ONLY",
      resource: "https://campaignos.example/mcp",
    });
    await codes.create(code);

    const mint = () =>
      ApiToken.create({
        userId,
        name: "Test client",
        tokenHash: randomUUID(),
        scope: "READ_ONLY",
        clientId: client.Id,
      });
    const first = await codes.findByCodeHash(code.CodeHash);
    const second = await codes.findByCodeHash(code.CodeHash);
    const token = mint();
    const loserToken = mint();
    first!.redeemFor(token.Id);
    second!.redeemFor(loserToken.Id);

    const { sessionsValidFrom } = await prisma.user.findUniqueOrThrow({
      where: { id: userId.toString() },
    });
    await expect(codes.redeem(first!, token, sessionsValidFrom)).resolves.toBe(
      true,
    );
    await expect(
      codes.redeem(second!, loserToken, sessionsValidFrom),
    ).rejects.toBeInstanceOf(OAuthAuthorizationCodeAlreadyUsedError);

    const reread = await codes.findByCodeHash(code.CodeHash);
    expect(reread!.IssuedTokenId?.toString()).toBe(token.Id.toString());
    await expect(
      prisma.apiToken.count({ where: { id: loserToken.Id.toString() } }),
    ).resolves.toBe(0);
    await expect(
      prisma.apiToken.count({ where: { id: token.Id.toString() } }),
    ).resolves.toBe(1);
  });
});

describe("PrismaOAuthAuthorizationCodeRepository.redeem owner re-check", () => {
  // A reset landing mid-exchange: the redemption writes nothing — no
  // consume, no token — rather than a token the reset already ran past.
  it("refuses, writing nothing, once the owner's sessions moved", async () => {
    const client = OAuthClient.create({
      clientName: "Test client",
      redirectUris: ["https://client.example/callback"],
    });
    await clients.create(client);
    createdClientIds.push(client.Id.toString());
    const userId = UserId.fromString(await createUserId());
    const code = OAuthAuthorizationCode.create({
      clientId: client.Id,
      userId,
      codeHash: randomUUID(),
      redirectUri: "https://client.example/callback",
      codeChallenge: "challenge",
      codeChallengeMethod: "S256",
      scope: "READ_ONLY",
      resource: "https://campaignos.example/mcp",
    });
    await codes.create(code);
    const { sessionsValidFrom } = await prisma.user.findUniqueOrThrow({
      where: { id: userId.toString() },
    });
    await prisma.user.update({
      where: { id: userId.toString() },
      data: { sessionsValidFrom: new Date(sessionsValidFrom.getTime() + 1000) },
    });

    const token = ApiToken.create({
      userId,
      name: "Test client",
      tokenHash: randomUUID(),
      scope: "READ_ONLY",
      clientId: client.Id,
    });
    const stored = await codes.findByCodeHash(code.CodeHash);
    stored!.redeemFor(token.Id);

    await expect(codes.redeem(stored!, token, sessionsValidFrom)).resolves.toBe(
      false,
    );
    const reread = await codes.findByCodeHash(code.CodeHash);
    expect(reread!.isConsumed()).toBe(false);
    await expect(
      prisma.apiToken.count({ where: { id: token.Id.toString() } }),
    ).resolves.toBe(0);
  });
});
