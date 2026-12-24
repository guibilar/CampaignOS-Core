import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  CampaignInvite,
  User,
  UserId,
  ValidationError,
} from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";
import { PrismaCampaignInviteRepository } from "./PrismaCampaignInviteRepository";

const repository = new PrismaCampaignInviteRepository();
const createdCampaignIds: string[] = [];
const createdUserIds: string[] = [];

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

async function createUser(email?: string): Promise<string> {
  const rawEmail = email ?? `test-user-${randomUUID()}@example.com`;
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

// Only an inviter who still holds MANAGE_MEMBERS can admit anyone: the
// campaign's OWNER, as a real membership row.
async function createInviter(campaignId: string): Promise<string> {
  const inviterId = await createUser();
  await prisma.campaignMember.create({
    data: { campaignId, userId: inviterId, role: "OWNER" },
  });
  return inviterId;
}

function makeInvite(overrides: {
  campaignId: string;
  invitedUserId: string;
  invitedByUserId: string;
  status?: "PENDING" | "ACCEPTED" | "REVOKED";
  role?: "PLAYER" | "OBSERVER" | "STORYTELLER" | "CO_STORYTELLER";
}): CampaignInvite {
  return CampaignInvite.create({
    campaignId: overrides.campaignId,
    invitedUserId: UserId.fromString(overrides.invitedUserId),
    role: overrides.role ?? "PLAYER",
    tokenHash: `hash-${randomUUID()}`,
    invitedByUserId: UserId.fromString(overrides.invitedByUserId),
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  });
}

afterEach(async () => {
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    createdUserIds.length = 0;
  }
});

describe("PrismaCampaignInviteRepository", () => {
  it("creates an invite and finds it by token hash", async () => {
    const campaignId = await createCampaign();
    const inviterId = await createUser();
    const inviteeId = await createUser();
    const invite = makeInvite({
      campaignId,
      invitedUserId: inviteeId,
      invitedByUserId: inviterId,
    });

    await repository.create(invite);
    const found = await repository.findByTokenHash(invite.TokenHash);

    expect(found).not.toBeNull();
    expect(found?.Id.equals(invite.Id)).toBe(true);
    expect(found?.InvitedUserId.toString()).toBe(inviteeId);
    expect(found?.Status).toBe("PENDING");
  });

  it("finds a pending invite by campaign and user", async () => {
    const campaignId = await createCampaign();
    const inviterId = await createUser();
    const inviteeId = await createUser();
    const invite = makeInvite({
      campaignId,
      invitedUserId: inviteeId,
      invitedByUserId: inviterId,
    });
    await repository.create(invite);

    const found = await repository.findPendingByCampaignAndUser(
      campaignId,
      UserId.fromString(inviteeId),
    );

    expect(found?.Id.equals(invite.Id)).toBe(true);
  });

  it("does not find a revoked invite via findPendingByCampaignAndUser", async () => {
    const campaignId = await createCampaign();
    const inviterId = await createUser();
    const inviteeId = await createUser();
    const invite = makeInvite({
      campaignId,
      invitedUserId: inviteeId,
      invitedByUserId: inviterId,
    });
    await repository.create(invite);
    invite.revoke();
    await repository.update(invite);

    const found = await repository.findPendingByCampaignAndUser(
      campaignId,
      UserId.fromString(inviteeId),
    );

    expect(found).toBeNull();
  });

  it("lists invites for a campaign", async () => {
    const campaignId = await createCampaign();
    const inviterId = await createUser();
    const inviteeAId = await createUser();
    const inviteeBId = await createUser();
    await repository.create(
      makeInvite({
        campaignId,
        invitedUserId: inviteeAId,
        invitedByUserId: inviterId,
      }),
    );
    await repository.create(
      makeInvite({
        campaignId,
        invitedUserId: inviteeBId,
        invitedByUserId: inviterId,
      }),
    );

    const invites = await repository.listByCampaign(campaignId);

    expect(invites.map((i) => i.InvitedUserId.toString()).sort()).toEqual(
      [inviteeAId, inviteeBId].sort(),
    );
  });

  it("rejects a second concurrent PENDING invite for the same campaign+user at the DB level", async () => {
    const campaignId = await createCampaign();
    const inviterId = await createUser();
    const inviteeId = await createUser();
    await repository.create(
      makeInvite({
        campaignId,
        invitedUserId: inviteeId,
        invitedByUserId: inviterId,
      }),
    );

    await expect(
      repository.create(
        makeInvite({
          campaignId,
          invitedUserId: inviteeId,
          invitedByUserId: inviterId,
        }),
      ),
    ).rejects.toThrow(ValidationError);
  });

  // The manager's revoke was computed from a read taken before the invitee
  // accepted; it must not flip the row back over the membership it created.
  it("refuses to write a revoke over an invite accepted since it was read", async () => {
    const campaignId = await createCampaign();
    const inviterId = await createInviter(campaignId);
    const inviteeId = await createUser();
    const invite = makeInvite({
      campaignId,
      invitedUserId: inviteeId,
      invitedByUserId: inviterId,
    });
    await repository.create(invite);
    const staleRead = (await repository.findById(invite.Id))!;
    await repository.acceptAndCreateMember(
      invite.Id,
      invite.TokenHash,
      UserId.fromString(inviteeId),
    );

    staleRead.revoke();
    await expect(repository.update(staleRead)).rejects.toThrow(ValidationError);
    expect((await repository.findById(invite.Id))?.Status).toBe("ACCEPTED");
  });

  it("allows a new PENDING invite once the prior one is revoked", async () => {
    const campaignId = await createCampaign();
    const inviterId = await createUser();
    const inviteeId = await createUser();
    const first = makeInvite({
      campaignId,
      invitedUserId: inviteeId,
      invitedByUserId: inviterId,
    });
    await repository.create(first);
    first.revoke();
    await repository.update(first);

    const second = makeInvite({
      campaignId,
      invitedUserId: inviteeId,
      invitedByUserId: inviterId,
    });
    await expect(repository.create(second)).resolves.toBeUndefined();
  });

  describe("acceptAndCreateMember", () => {
    it("marks the invite ACCEPTED and creates the CampaignMember", async () => {
      const campaignId = await createCampaign();
      const inviterId = await createInviter(campaignId);
      const inviteeId = await createUser();
      const invite = makeInvite({
        campaignId,
        invitedUserId: inviteeId,
        invitedByUserId: inviterId,
        role: "OBSERVER",
      });
      await repository.create(invite);

      const member = await repository.acceptAndCreateMember(
        invite.Id,
        invite.TokenHash,
        UserId.fromString(inviteeId),
      );

      expect(member.UserId.toString()).toBe(inviteeId);
      expect(member.CampaignId).toBe(campaignId);
      expect(member.Role).toBe("OBSERVER");

      const persisted = await repository.findByTokenHash(invite.TokenHash);
      expect(persisted?.Status).toBe("ACCEPTED");
      expect(persisted?.AcceptedAt).not.toBeNull();

      // Cleanup: CampaignMember isn't tracked by createdCampaignIds/UserIds
      // deletion (cascades on campaign delete), so nothing extra needed here.
    });

    // The service's "already a member" check runs outside this transaction:
    // a manager adding the user directly mid-accept must not 500.
    it("reports a membership created in the meantime as a ValidationError", async () => {
      const campaignId = await createCampaign();
      const inviterId = await createInviter(campaignId);
      const inviteeId = await createUser();
      const invite = makeInvite({
        campaignId,
        invitedUserId: inviteeId,
        invitedByUserId: inviterId,
      });
      await repository.create(invite);
      await prisma.campaignMember.create({
        data: { campaignId, userId: inviteeId, role: "PLAYER" },
      });

      await expect(
        repository.acceptAndCreateMember(
          invite.Id,
          invite.TokenHash,
          UserId.fromString(inviteeId),
        ),
      ).rejects.toThrow(ValidationError);
    });

    // A reissue replaces the token (and may change the role) while the old
    // link is being accepted: the superseded token must not get in.
    it("refuses a token the invite no longer carries", async () => {
      const campaignId = await createCampaign();
      const inviterId = await createInviter(campaignId);
      const inviteeId = await createUser();
      const invite = makeInvite({
        campaignId,
        invitedUserId: inviteeId,
        invitedByUserId: inviterId,
      });
      await repository.create(invite);
      await prisma.campaignInvite.update({
        where: { id: invite.Id.toString() },
        data: { tokenHash: `reissued-${invite.TokenHash}` },
      });

      await expect(
        repository.acceptAndCreateMember(
          invite.Id,
          invite.TokenHash,
          UserId.fromString(inviteeId),
        ),
      ).rejects.toThrow("This invite is no longer valid.");
    });

    it("refuses an expired invite even while still PENDING", async () => {
      const campaignId = await createCampaign();
      const inviterId = await createInviter(campaignId);
      const inviteeId = await createUser();
      const invite = makeInvite({
        campaignId,
        invitedUserId: inviteeId,
        invitedByUserId: inviterId,
      });
      await repository.create(invite);
      await prisma.campaignInvite.update({
        where: { id: invite.Id.toString() },
        data: { expiresAt: new Date(Date.now() - 1_000) },
      });

      await expect(
        repository.acceptAndCreateMember(
          invite.Id,
          invite.TokenHash,
          UserId.fromString(inviteeId),
        ),
      ).rejects.toThrow("This invite is no longer valid.");
    });

    it("refuses an invite into a campaign archived since it was sent", async () => {
      const campaignId = await createCampaign();
      const inviterId = await createInviter(campaignId);
      const inviteeId = await createUser();
      const invite = makeInvite({
        campaignId,
        invitedUserId: inviteeId,
        invitedByUserId: inviterId,
      });
      await repository.create(invite);
      await prisma.campaign.update({
        where: { id: campaignId },
        data: { archivedAt: new Date() },
      });

      await expect(
        repository.acceptAndCreateMember(
          invite.Id,
          invite.TokenHash,
          UserId.fromString(inviteeId),
        ),
      ).rejects.toThrow("This invite is no longer valid.");
      expect(
        await prisma.campaignMember.count({
          where: { campaignId, userId: inviteeId },
        }),
      ).toBe(0);
      expect(
        (
          await prisma.campaignInvite.findUniqueOrThrow({
            where: { id: invite.Id.toString() },
          })
        ).status,
      ).toBe("PENDING");
    });

    it("creates the member with the role the row holds now", async () => {
      const campaignId = await createCampaign();
      const inviterId = await createInviter(campaignId);
      const inviteeId = await createUser();
      const invite = makeInvite({
        campaignId,
        invitedUserId: inviteeId,
        invitedByUserId: inviterId,
        role: "STORYTELLER",
      });
      await repository.create(invite);
      await prisma.campaignInvite.update({
        where: { id: invite.Id.toString() },
        data: { role: "OBSERVER" },
      });

      const member = await repository.acceptAndCreateMember(
        invite.Id,
        invite.TokenHash,
        UserId.fromString(inviteeId),
      );

      expect(member.Role).toBe("OBSERVER");
    });

    it("only lets one of two concurrent accepts succeed", async () => {
      const campaignId = await createCampaign();
      const inviterId = await createInviter(campaignId);
      const inviteeId = await createUser();
      const invite = makeInvite({
        campaignId,
        invitedUserId: inviteeId,
        invitedByUserId: inviterId,
      });
      await repository.create(invite);

      const results = await Promise.allSettled([
        repository.acceptAndCreateMember(
          invite.Id,
          invite.TokenHash,
          UserId.fromString(inviteeId),
        ),
        repository.acceptAndCreateMember(
          invite.Id,
          invite.TokenHash,
          UserId.fromString(inviteeId),
        ),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      const members = await prisma.campaignMember.findMany({
        where: { campaignId, userId: inviteeId },
      });
      expect(members).toHaveLength(1);
    });

    // The invite is only as good as the authority that issued it.
    it("refuses an invite whose inviter can no longer manage members", async () => {
      const changes: Array<(campaignId: string, inviterId: string) => unknown> =
        [
          (campaignId, inviterId) =>
            prisma.campaignMember.update({
              where: { campaignId_userId: { campaignId, userId: inviterId } },
              data: { role: "STORYTELLER" },
            }),
          (campaignId, inviterId) =>
            prisma.campaignMember.delete({
              where: { campaignId_userId: { campaignId, userId: inviterId } },
            }),
          (_campaignId, inviterId) =>
            prisma.user.update({
              where: { id: inviterId },
              data: { bannedAt: new Date() },
            }),
          (_campaignId, inviterId) =>
            prisma.user.update({
              where: { id: inviterId },
              data: { deletedAt: new Date() },
            }),
        ];

      for (const change of changes) {
        const campaignId = await createCampaign();
        const inviterId = await createInviter(campaignId);
        const inviteeId = await createUser();
        const invite = makeInvite({
          campaignId,
          invitedUserId: inviteeId,
          invitedByUserId: inviterId,
        });
        await repository.create(invite);
        await change(campaignId, inviterId);

        await expect(
          repository.acceptAndCreateMember(
            invite.Id,
            invite.TokenHash,
            UserId.fromString(inviteeId),
          ),
        ).rejects.toThrow("This invite is no longer valid.");
        expect(
          await prisma.campaignMember.count({
            where: { campaignId, userId: inviteeId },
          }),
        ).toBe(0);
        expect(
          (
            await prisma.campaignInvite.findUniqueOrThrow({
              where: { id: invite.Id.toString() },
            })
          ).status,
        ).toBe("PENDING");
      }
    });

    it("honours a resend by a current manager after the original inviter lost the right", async () => {
      const campaignId = await createCampaign();
      const originalInviterId = await createInviter(campaignId);
      const inviteeId = await createUser();
      const invite = makeInvite({
        campaignId,
        invitedUserId: inviteeId,
        invitedByUserId: originalInviterId,
      });
      await repository.create(invite);
      // Ownership moves on: the original inviter is demoted, a new owner
      // resends.
      await prisma.campaignMember.update({
        where: {
          campaignId_userId: { campaignId, userId: originalInviterId },
        },
        data: { role: "STORYTELLER" },
      });
      const newOwnerId = await createInviter(campaignId);

      invite.reissue(
        `hash-${randomUUID()}`,
        new Date(Date.now() + 60_000),
        "PLAYER",
        UserId.fromString(newOwnerId),
      );
      await repository.update(invite);
      expect(
        (
          await repository.findByTokenHash(invite.TokenHash)
        )?.InvitedByUserId.toString(),
      ).toBe(newOwnerId);

      const member = await repository.acceptAndCreateMember(
        invite.Id,
        invite.TokenHash,
        UserId.fromString(inviteeId),
      );

      expect(member.UserId.toString()).toBe(inviteeId);
    });
  });
});
