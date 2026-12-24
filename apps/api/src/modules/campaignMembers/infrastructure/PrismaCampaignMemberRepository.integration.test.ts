import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  AdminAuditEntry,
  CampaignMember,
  User,
  UserId,
  ValidationError,
} from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";
import { PrismaCampaignMemberRepository } from "./PrismaCampaignMemberRepository";

const repository = new PrismaCampaignMemberRepository();
const createdCampaignIds: string[] = [];
const createdUserIds: string[] = [];

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

async function createUser(): Promise<string> {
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
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });
    createdUserIds.length = 0;
  }
});

describe("PrismaCampaignMemberRepository", () => {
  it("creates a member and finds it by campaign and user", async () => {
    const campaignId = await createCampaign();
    const userId = await createUser();
    const member = CampaignMember.create({
      campaignId,
      userId: UserId.fromString(userId),
      role: "OWNER",
    });

    await repository.create(member);
    const found = await repository.findByCampaignAndUser(
      campaignId,
      UserId.fromString(userId),
    );

    expect(found).not.toBeNull();
    expect(found?.CampaignId).toBe(campaignId);
    expect(found?.UserId.toString()).toBe(userId);
    expect(found?.Role).toBe("OWNER");
  });

  it("returns null when no membership exists", async () => {
    const campaignId = await createCampaign();

    const found = await repository.findByCampaignAndUser(
      campaignId,
      UserId.create(),
    );

    expect(found).toBeNull();
  });

  it("lists members for a campaign", async () => {
    const campaignId = await createCampaign();
    const ownerId = await createUser();
    const playerId = await createUser();
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(ownerId),
        role: "OWNER",
      }),
    );
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(playerId),
        role: "PLAYER",
      }),
    );

    const members = await repository.listByCampaign(campaignId);

    expect(members.map((m) => m.UserId.toString()).sort()).toEqual(
      [ownerId, playerId].sort(),
    );
  });

  it("updates a member's role", async () => {
    const campaignId = await createCampaign();
    const userId = await createUser();
    const member = CampaignMember.create({
      campaignId,
      userId: UserId.fromString(userId),
      role: "PLAYER",
    });
    await repository.create(member);

    member.changeRole("STORYTELLER");
    await repository.update(member, "PLAYER");

    const found = await repository.findByCampaignAndUser(
      campaignId,
      UserId.fromString(userId),
    );
    expect(found?.Role).toBe("STORYTELLER");
  });

  it.each(["CO_STORYTELLER", "OBSERVER"] as const)(
    "persists the %s role",
    async (role) => {
      const campaignId = await createCampaign();
      const userId = await createUser();
      const member = CampaignMember.create({
        campaignId,
        userId: UserId.fromString(userId),
        role,
      });

      await repository.create(member);
      const found = await repository.findByCampaignAndUser(
        campaignId,
        UserId.fromString(userId),
      );

      expect(found?.Role).toBe(role);
    },
  );

  it("deletes a member", async () => {
    const campaignId = await createCampaign();
    const userId = await createUser();
    const member = CampaignMember.create({
      campaignId,
      userId: UserId.fromString(userId),
      role: "PLAYER",
    });
    await repository.create(member);

    await repository.delete(campaignId, UserId.fromString(userId));

    const found = await repository.findByCampaignAndUser(
      campaignId,
      UserId.fromString(userId),
    );
    expect(found).toBeNull();
  });

  // leaveCampaign and removeMember both look the member up first, then
  // delete: two concurrent calls on one member both pass the lookup and the
  // second delete used to hit Prisma P2025 and surface as a 500.
  it("treats deleting an already-removed member as a no-op", async () => {
    const campaignId = await createCampaign();
    const userId = await createUser();
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(userId),
        role: "PLAYER",
      }),
    );

    await repository.delete(campaignId, UserId.fromString(userId));

    await expect(
      repository.delete(campaignId, UserId.fromString(userId)),
    ).resolves.toBeUndefined();
  });

  it("rejects a second OWNER for the same campaign at the DB level", async () => {
    const campaignId = await createCampaign();
    const firstOwnerId = await createUser();
    const secondOwnerId = await createUser();
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(firstOwnerId),
        role: "OWNER",
      }),
    );

    await expect(
      repository.create(
        CampaignMember.create({
          campaignId,
          userId: UserId.fromString(secondOwnerId),
          role: "OWNER",
        }),
      ),
    ).rejects.toThrow();
  });

  it("atomically transfers ownership to another member", async () => {
    const campaignId = await createCampaign();
    const ownerId = await createUser();
    const memberId = await createUser();
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(ownerId),
        role: "OWNER",
      }),
    );
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(memberId),
        role: "PLAYER",
      }),
    );

    await repository.transferOwnership(
      campaignId,
      UserId.fromString(ownerId),
      UserId.fromString(memberId),
      "STORYTELLER",
    );

    const oldOwner = await repository.findByCampaignAndUser(
      campaignId,
      UserId.fromString(ownerId),
    );
    const newOwner = await repository.findByCampaignAndUser(
      campaignId,
      UserId.fromString(memberId),
    );
    expect(oldOwner?.Role).toBe("STORYTELLER");
    expect(newOwner?.Role).toBe("OWNER");
  });

  // The outgoing owner is resolved inside the transaction, so the current
  // owner is demoted even when the caller passes null for it — the fix that
  // removed the racy pre-transaction lookup from the service.
  it("resolves and demotes the current owner in-transaction, ignoring the passed arg", async () => {
    const campaignId = await createCampaign();
    const ownerId = await createUser();
    const memberId = await createUser();
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(ownerId),
        role: "OWNER",
      }),
    );
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(memberId),
        role: "PLAYER",
      }),
    );

    // Pass null for the current owner: the repository must still find and
    // demote the real OWNER inside the transaction.
    await repository.transferOwnership(
      campaignId,
      null,
      UserId.fromString(memberId),
      "STORYTELLER",
    );

    const oldOwner = await repository.findByCampaignAndUser(
      campaignId,
      UserId.fromString(ownerId),
    );
    const newOwner = await repository.findByCampaignAndUser(
      campaignId,
      UserId.fromString(memberId),
    );
    expect(oldOwner?.Role).toBe("STORYTELLER");
    expect(newOwner?.Role).toBe("OWNER");
  });

  // The SysAdmin recovery path re-checks the outgoing owner in-transaction:
  // an owner unbanned after the admin's pre-check keeps the campaign.
  it("refuses a recovery transfer once the outgoing owner can sign in again", async () => {
    const campaignId = await createCampaign();
    const ownerId = await createUser();
    const memberId = await createUser();
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(ownerId),
        role: "OWNER",
      }),
    );
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(memberId),
        role: "PLAYER",
      }),
    );

    await expect(
      repository.transferOwnership(
        campaignId,
        null,
        UserId.fromString(memberId),
        "STORYTELLER",
        { onlyIfOwnerCannotSignIn: true },
      ),
    ).rejects.toThrow("can still sign in");
    expect(
      (
        await repository.findByCampaignAndUser(
          campaignId,
          UserId.fromString(ownerId),
        )
      )?.Role,
    ).toBe("OWNER");

    await prisma.user.update({
      where: { id: ownerId },
      data: { bannedAt: new Date() },
    });
    await repository.transferOwnership(
      campaignId,
      null,
      UserId.fromString(memberId),
      "STORYTELLER",
      { onlyIfOwnerCannotSignIn: true },
    );
    expect(
      (
        await repository.findByCampaignAndUser(
          campaignId,
          UserId.fromString(memberId),
        )
      )?.Role,
    ).toBe("OWNER");
  });

  // Concurrent transfers: the loser fails its promote on the one-OWNER index.
  // It must surface as a ValidationError the client can read, never a raw
  // P2002 (a masked 500), and the campaign must end with exactly one owner.
  it("refuses a transfer from a caller who no longer owns the campaign", async () => {
    const campaignId = await createCampaign();
    const ownerId = await createUser();
    const firstTarget = await createUser();
    const secondTarget = await createUser();
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(ownerId),
        role: "OWNER",
      }),
    );
    for (const target of [firstTarget, secondTarget]) {
      await repository.create(
        CampaignMember.create({
          campaignId,
          userId: UserId.fromString(target),
          role: "PLAYER",
        }),
      );
    }

    // Two tabs of the same owner, each already past the guard: the first
    // hands the campaign to firstTarget...
    await repository.transferOwnership(
      campaignId,
      UserId.fromString(ownerId),
      UserId.fromString(firstTarget),
      "STORYTELLER",
    );
    // ...and the second must not take it from them.
    await expect(
      repository.transferOwnership(
        campaignId,
        UserId.fromString(ownerId),
        UserId.fromString(secondTarget),
        "STORYTELLER",
      ),
    ).rejects.toThrow(/changed while the transfer was in progress/);

    const roles = new Map(
      (await repository.listByCampaign(campaignId)).map((member) => [
        member.UserId.toString(),
        member.Role,
      ]),
    );
    expect(roles.get(firstTarget)).toBe("OWNER");
    expect(roles.get(secondTarget)).toBe("PLAYER");
    expect(roles.get(ownerId)).toBe("STORYTELLER");
  });

  it("reports a losing concurrent transfer as a ValidationError", async () => {
    const campaignId = await createCampaign();
    const ownerId = await createUser();
    const candidates = [
      await createUser(),
      await createUser(),
      await createUser(),
    ];
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(ownerId),
        role: "OWNER",
      }),
    );
    for (const candidate of candidates) {
      await repository.create(
        CampaignMember.create({
          campaignId,
          userId: UserId.fromString(candidate),
          role: "PLAYER",
        }),
      );
    }

    const results = await Promise.allSettled(
      candidates.map((candidate) =>
        repository.transferOwnership(
          campaignId,
          null,
          UserId.fromString(candidate),
          "STORYTELLER",
        ),
      ),
    );

    for (const result of results) {
      if (result.status === "rejected") {
        expect(result.reason).toBeInstanceOf(ValidationError);
      }
    }
    const owners = (await repository.listByCampaign(campaignId)).filter(
      (member) => member.Role === "OWNER",
    );
    expect(owners).toHaveLength(1);
  });
});

describe("PrismaCampaignMemberRepository removals", () => {
  it("unlinks the removed player's characters in the same step", async () => {
    const campaignId = await createCampaign();
    const playerId = await createUser();
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(playerId),
        role: "PLAYER",
      }),
    );
    const pc = await prisma.entity.create({
      data: {
        id: randomUUID(),
        campaignId,
        type: "Wayfarer",
        category: "CHARACTER",
        hiddenFromGraph: false,
        name: `pc-${randomUUID()}`,
        visibility: "PUBLIC",
        isPlayerCharacter: true,
        ownerUserId: playerId,
      },
    });

    await repository.delete(campaignId, UserId.fromString(playerId));

    const after = await prisma.entity.findUnique({ where: { id: pc.id } });
    // Still a PC, just unowned: a re-invite does not hand it back.
    expect(after?.isPlayerCharacter).toBe(true);
    expect(after?.ownerUserId).toBeNull();
  });

  it("drops the removed player from note and relationship handouts in this campaign only", async () => {
    const campaignId = await createCampaign();
    const otherCampaignId = await createCampaign();
    const playerId = await createUser();
    const keptId = await createUser();
    for (const cid of [campaignId, otherCampaignId]) {
      await repository.create(
        CampaignMember.create({
          campaignId: cid,
          userId: UserId.fromString(playerId),
          role: "PLAYER",
        }),
      );
    }
    const makeNote = (cid: string) =>
      prisma.note.create({
        data: {
          id: randomUUID(),
          campaignId: cid,
          authorId: keptId,
          title: "handout",
          content: "",
          visibility: "TARGETED",
          recipients: {
            create: [{ userId: playerId }, { userId: keptId }],
          },
        },
      });
    const note = await makeNote(campaignId);
    const otherNote = await makeNote(otherCampaignId);
    const makeEntity = (name: string) =>
      prisma.entity.create({
        data: {
          id: randomUUID(),
          campaignId,
          type: "NPC",
          category: "CHARACTER",
          hiddenFromGraph: false,
          name: `${name}-${randomUUID()}`,
          visibility: "PUBLIC",
        },
      });
    const source = await makeEntity("source");
    const target = await makeEntity("target");
    const relationship = await prisma.relationship.create({
      data: {
        id: randomUUID(),
        campaignId,
        sourceEntityId: source.id,
        targetEntityId: target.id,
        type: "knows",
        visibility: "TARGETED",
        recipients: { create: [{ userId: playerId }, { userId: keptId }] },
      },
    });

    await repository.delete(campaignId, UserId.fromString(playerId));

    const noteRecipients = await prisma.noteRecipient.findMany({
      where: { noteId: note.id },
      select: { userId: true },
    });
    expect(noteRecipients.map((r) => r.userId)).toEqual([keptId]);
    const relationshipRecipients = await prisma.relationshipRecipient.findMany({
      where: { relationshipId: relationship.id },
      select: { userId: true },
    });
    expect(relationshipRecipients.map((r) => r.userId)).toEqual([keptId]);
    // Still a member of the other campaign, so that handout is untouched.
    const otherRecipients = await prisma.noteRecipient.findMany({
      where: { noteId: otherNote.id },
    });
    expect(otherRecipients).toHaveLength(2);
  });

  it("narrows a handout addressed only to the removed player to Storyteller-only", async () => {
    const campaignId = await createCampaign();
    const playerId = await createUser();
    const authorId = await createUser();
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(playerId),
        role: "PLAYER",
      }),
    );
    const note = await prisma.note.create({
      data: {
        id: randomUUID(),
        campaignId,
        authorId,
        title: "handout",
        content: "",
        visibility: "TARGETED",
        recipients: { create: [{ userId: playerId }] },
      },
    });
    const [source, target] = await Promise.all(
      ["a", "b"].map((name) =>
        prisma.entity.create({
          data: {
            id: randomUUID(),
            campaignId,
            type: "NPC",
            category: "CHARACTER",
            hiddenFromGraph: false,
            name: `${name}-${randomUUID()}`,
            visibility: "PUBLIC",
          },
        }),
      ),
    );
    const relationship = await prisma.relationship.create({
      data: {
        id: randomUUID(),
        campaignId,
        sourceEntityId: source.id,
        targetEntityId: target.id,
        type: "knows",
        visibility: "TARGETED",
        recipients: { create: [{ userId: playerId }] },
      },
    });
    const session = await prisma.session.create({
      data: {
        id: randomUUID(),
        campaignId,
        sessionNumber: 1,
        date: new Date(),
        attendees: { create: [{ userId: playerId }] },
      },
    });

    await repository.delete(campaignId, UserId.fromString(playerId));

    const narrowed = await prisma.note.findUniqueOrThrow({
      where: { id: note.id },
    });
    expect(narrowed.visibility).toBe("PRIVATE");
    // The note's edit-conflict stamp is left alone, so an author's open edit
    // doesn't read as stale because a member left.
    expect(narrowed.updatedAt.getTime()).toBe(note.updatedAt.getTime());
    expect(
      (
        await prisma.relationship.findUniqueOrThrow({
          where: { id: relationship.id },
        })
      ).visibility,
    ).toBe("STORYTELLER");
    expect(
      await prisma.sessionAttendee.count({ where: { sessionId: session.id } }),
    ).toBe(0);
  });

  it("reports a duplicate membership as such, not as an owner conflict", async () => {
    const campaignId = await createCampaign();
    const userId = await createUser();
    const member = () =>
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(userId),
        role: "PLAYER",
      });
    await repository.create(member());

    await expect(repository.create(member())).rejects.toThrow(
      "already a member",
    );
  });

  it("reports a role change for a member removed meanwhile as not found", async () => {
    const campaignId = await createCampaign();
    const playerId = await createUser();
    const member = CampaignMember.create({
      campaignId,
      userId: UserId.fromString(playerId),
      role: "PLAYER",
    });
    await repository.create(member);
    const stale = (await repository.findByCampaignAndUser(
      campaignId,
      UserId.fromString(playerId),
    ))!;

    await repository.delete(campaignId, UserId.fromString(playerId));
    stale.changeRole("OBSERVER");
    await expect(repository.update(stale, "PLAYER")).rejects.toThrow(
      "no longer a member",
    );
  });

  it("refuses a role change when the member was made OWNER after it was read", async () => {
    const campaignId = await createCampaign();
    const playerId = await createUser();
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(playerId),
        role: "STORYTELLER",
      }),
    );
    const stale = (await repository.findByCampaignAndUser(
      campaignId,
      UserId.fromString(playerId),
    ))!;
    await repository.transferOwnership(
      campaignId,
      null,
      UserId.fromString(playerId),
      "STORYTELLER",
    );

    stale.changeRole("PLAYER");
    await expect(repository.update(stale, "STORYTELLER")).rejects.toThrow(
      "role changed",
    );
    const after = await repository.findByCampaignAndUser(
      campaignId,
      UserId.fromString(playerId),
    );
    expect(after?.Role).toBe("OWNER");
  });

  it("never deletes the OWNER row, even when the caller read a lesser role", async () => {
    const campaignId = await createCampaign();
    const ownerId = await createUser();
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(ownerId),
        role: "OWNER",
      }),
    );

    await expect(
      repository.delete(campaignId, UserId.fromString(ownerId)),
    ).rejects.toThrow("owns this campaign");
    const after = await repository.findByCampaignAndUser(
      campaignId,
      UserId.fromString(ownerId),
    );
    expect(after?.Role).toBe("OWNER");
  });

  it.each(["deletedAt", "bannedAt"] as const)(
    "refuses to transfer ownership to an account with %s set, keeping the owner",
    async (column) => {
      const campaignId = await createCampaign();
      const ownerId = await createUser();
      const targetId = await createUser();
      await repository.create(
        CampaignMember.create({
          campaignId,
          userId: UserId.fromString(ownerId),
          role: "OWNER",
        }),
      );
      await repository.create(
        CampaignMember.create({
          campaignId,
          userId: UserId.fromString(targetId),
          role: "PLAYER",
        }),
      );
      await prisma.user.update({
        where: { id: targetId },
        data: { [column]: new Date() },
      });

      await expect(
        repository.transferOwnership(
          campaignId,
          null,
          UserId.fromString(targetId),
          "STORYTELLER",
        ),
      ).rejects.toThrow("can't take ownership");
      const owner = await repository.findByCampaignAndUser(
        campaignId,
        UserId.fromString(ownerId),
      );
      expect(owner?.Role).toBe("OWNER");
    },
  );

  it("refuses to transfer ownership to a member removed meanwhile, keeping the owner", async () => {
    const campaignId = await createCampaign();
    const ownerId = await createUser();
    const targetId = await createUser();
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(ownerId),
        role: "OWNER",
      }),
    );

    await expect(
      repository.transferOwnership(
        campaignId,
        UserId.fromString(ownerId),
        UserId.fromString(targetId),
        "STORYTELLER",
      ),
    ).rejects.toThrow("no longer a member");
    // The demote rolled back with the failed promote.
    const owner = await repository.findByCampaignAndUser(
      campaignId,
      UserId.fromString(ownerId),
    );
    expect(owner?.Role).toBe("OWNER");
  });
});

describe("PrismaCampaignMemberRepository and pending sheet change requests", () => {
  async function seedPlayerWithPendingRequest(role: "PLAYER" | "OWNER") {
    const campaignId = await createCampaign();
    const playerId = await createUser();
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(playerId),
        role,
      }),
    );
    const pc = await prisma.entity.create({
      data: {
        id: randomUUID(),
        campaignId,
        type: "Wayfarer",
        category: "CHARACTER",
        hiddenFromGraph: false,
        name: `pc-${randomUUID()}`,
        visibility: "PUBLIC",
        isPlayerCharacter: true,
        ownerUserId: playerId,
      },
    });
    const request = await prisma.sheetChangeRequest.create({
      data: {
        id: randomUUID(),
        campaignId,
        entityId: pc.id,
        requesterUserId: playerId,
        proposedExtensionValues: { str: 60 },
      },
    });
    return { campaignId, playerId, requestId: request.id };
  }

  async function statusOf(id: string) {
    return (
      await prisma.sheetChangeRequest.findUniqueOrThrow({ where: { id } })
    ).status;
  }

  it("closes a removed player's pending request, which would otherwise lock the sheet", async () => {
    const { campaignId, playerId, requestId } =
      await seedPlayerWithPendingRequest("PLAYER");

    await repository.delete(campaignId, UserId.fromString(playerId));

    expect(await statusOf(requestId)).toBe("REJECTED");
  });

  it("closes the pending request when the player is moved off PLAYER", async () => {
    const { campaignId, playerId, requestId } =
      await seedPlayerWithPendingRequest("PLAYER");

    await repository.update(
      CampaignMember.rehydrate({
        campaignId,
        userId: UserId.fromString(playerId),
        role: "OBSERVER",
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      "PLAYER",
    );

    expect(await statusOf(requestId)).toBe("REJECTED");
  });

  it("keeps the pending request when the role stays PLAYER", async () => {
    const { campaignId, playerId, requestId } =
      await seedPlayerWithPendingRequest("PLAYER");

    await repository.update(
      CampaignMember.rehydrate({
        campaignId,
        userId: UserId.fromString(playerId),
        role: "PLAYER",
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      "PLAYER",
    );

    expect(await statusOf(requestId)).toBe("PENDING");
  });

  it("closes the new owner's pending request on an ownership transfer", async () => {
    const { campaignId, playerId, requestId } =
      await seedPlayerWithPendingRequest("PLAYER");
    const ownerId = await createUser();
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(ownerId),
        role: "OWNER",
      }),
    );

    await repository.transferOwnership(
      campaignId,
      UserId.fromString(ownerId),
      UserId.fromString(playerId),
      "STORYTELLER",
    );

    expect(await statusOf(requestId)).toBe("REJECTED");
  });
});

describe("PrismaCampaignMemberRepository.findByCampaignAndUsers", () => {
  it("returns exactly the given users' memberships in the given campaign", async () => {
    const [campaignId, otherCampaignId] = [
      await createCampaign(),
      await createCampaign(),
    ];
    const [member, otherCampaignOnly, stranger] = [
      await createUser(),
      await createUser(),
      await createUser(),
    ];
    await repository.create(
      CampaignMember.create({
        campaignId,
        userId: UserId.fromString(member),
        role: "PLAYER",
      }),
    );
    await repository.create(
      CampaignMember.create({
        campaignId: otherCampaignId,
        userId: UserId.fromString(otherCampaignOnly),
        role: "PLAYER",
      }),
    );

    const found = await repository.findByCampaignAndUsers(
      campaignId,
      [member, otherCampaignOnly, stranger].map((id) => UserId.fromString(id)),
    );

    expect(found.map((row) => row.UserId.toString())).toEqual([member]);
    expect(found[0].CampaignId).toBe(campaignId);
  });
});

// The SysAdmin recovery path's audit row is written by the transfer's own
// transaction, from the owner that transaction demoted — and not at all when
// the transfer is refused.
describe("PrismaCampaignMemberRepository.transferOwnership audit", () => {
  async function setUp() {
    const campaignId = await createCampaign();
    const ownerId = await createUser();
    const targetId = await createUser();
    for (const [userId, role] of [
      [ownerId, "OWNER"],
      [targetId, "PLAYER"],
    ] as const) {
      await repository.create(
        CampaignMember.create({
          campaignId,
          userId: UserId.fromString(userId),
          role,
        }),
      );
    }
    return { campaignId, ownerId, targetId };
  }

  function auditBuilder(campaignId: string, targetId: string) {
    return (from: string | null) =>
      AdminAuditEntry.create({
        actorUserId: null,
        action: "TRANSFER_CAMPAIGN_OWNERSHIP",
        targetUserId: UserId.fromString(targetId),
        targetType: "Campaign",
        targetId: campaignId,
        metadata: { fromUserId: from },
        ip: "198.51.100.40",
      });
  }

  afterEach(async () => {
    await prisma.adminAuditLog.deleteMany({ where: { ip: "198.51.100.40" } });
  });

  it("writes the entry naming the owner it demoted", async () => {
    const { campaignId, ownerId, targetId } = await setUp();
    await prisma.user.update({
      where: { id: ownerId },
      data: { bannedAt: new Date() },
    });

    await repository.transferOwnership(
      campaignId,
      null,
      UserId.fromString(targetId),
      "STORYTELLER",
      {
        onlyIfOwnerCannotSignIn: true,
        audit: auditBuilder(campaignId, targetId),
      },
    );

    const rows = await prisma.adminAuditLog.findMany({
      where: { targetId: campaignId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.metadata).toEqual({ fromUserId: ownerId });
  });

  it("writes nothing when the transfer is refused", async () => {
    const { campaignId, targetId } = await setUp();

    // The owner can still sign in, so the recovery path refuses.
    await expect(
      repository.transferOwnership(
        campaignId,
        null,
        UserId.fromString(targetId),
        "STORYTELLER",
        {
          onlyIfOwnerCannotSignIn: true,
          audit: auditBuilder(campaignId, targetId),
        },
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      prisma.adminAuditLog.count({ where: { targetId: campaignId } }),
    ).resolves.toBe(0);
  });
});
