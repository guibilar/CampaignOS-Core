import { describe, expect, it } from "vitest";
import { CampaignInvite } from "./CampaignInvite";
import { CampaignInviteId } from "./CampaignInviteId";
import { CampaignInviteStatus } from "./CampaignInviteStatus";
import { UserId } from "../user";

const validProps = {
  campaignId: "campaign-1",
  invitedUserId: UserId.create(),
  role: "PLAYER" as const,
  tokenHash: "hash-1",
  invitedByUserId: UserId.create(),
  expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
};

describe("CampaignInvite", () => {
  it("creates a pending invite with defaults", () => {
    const invite = CampaignInvite.create(validProps);

    expect(invite.CampaignId).toBe(validProps.campaignId);
    expect(invite.InvitedUserId.equals(validProps.invitedUserId)).toBe(true);
    expect(invite.Role).toBe("PLAYER");
    expect(invite.TokenHash).toBe(validProps.tokenHash);
    expect(invite.Status).toBe(CampaignInviteStatus.PENDING);
    expect(invite.InvitedByUserId.equals(validProps.invitedByUserId)).toBe(
      true,
    );
    expect(invite.AcceptedAt).toBeNull();
  });

  it("rehydrates preserving id and timestamps", () => {
    const id = CampaignInviteId.create();
    const createdAt = new Date("2024-01-01T00:00:00Z");
    const updatedAt = new Date("2024-02-01T00:00:00Z");

    const invite = CampaignInvite.rehydrate({
      id,
      ...validProps,
      status: CampaignInviteStatus.ACCEPTED,
      acceptedAt: updatedAt,
      createdAt,
      updatedAt,
    });

    expect(invite.Id.equals(id)).toBe(true);
    expect(invite.Status).toBe(CampaignInviteStatus.ACCEPTED);
    expect(invite.AcceptedAt).toBe(updatedAt);
    expect(invite.CreatedAt).toBe(createdAt);
    expect(invite.UpdatedAt).toBe(updatedAt);
  });

  describe("isExpired / isPending", () => {
    it("is pending and not expired for a future expiresAt", () => {
      const invite = CampaignInvite.create(validProps);

      expect(invite.isExpired()).toBe(false);
      expect(invite.isPending()).toBe(true);
    });

    it("is expired and not pending once expiresAt has passed", () => {
      const invite = CampaignInvite.create({
        ...validProps,
        expiresAt: new Date(Date.now() - 1000),
      });

      expect(invite.isExpired()).toBe(true);
      expect(invite.isPending()).toBe(false);
    });

    it.each([CampaignInviteStatus.ACCEPTED, CampaignInviteStatus.REVOKED])(
      "is not pending when status is %s even if not expired",
      (status) => {
        const invite = makeInviteWithStatus(status);

        expect(invite.isPending()).toBe(false);
      },
    );
  });

  describe("accept", () => {
    it("transitions a pending invite to ACCEPTED", () => {
      const invite = CampaignInvite.create(validProps);

      invite.accept();

      expect(invite.Status).toBe(CampaignInviteStatus.ACCEPTED);
      expect(invite.AcceptedAt).not.toBeNull();
    });

    it("rejects accepting an expired invite", () => {
      const invite = CampaignInvite.create({
        ...validProps,
        expiresAt: new Date(Date.now() - 1000),
      });

      expect(() => invite.accept()).toThrow(
        "Only a pending, non-expired invite can be accepted.",
      );
    });

    it.each([CampaignInviteStatus.ACCEPTED, CampaignInviteStatus.REVOKED])(
      "rejects accepting from %s",
      (status) => {
        const invite = makeInviteWithStatus(status);

        expect(() => invite.accept()).toThrow(
          "Only a pending, non-expired invite can be accepted.",
        );
      },
    );
  });

  describe("revoke", () => {
    it("transitions a pending invite to REVOKED", () => {
      const invite = CampaignInvite.create(validProps);

      invite.revoke();

      expect(invite.Status).toBe(CampaignInviteStatus.REVOKED);
    });

    it.each([CampaignInviteStatus.ACCEPTED, CampaignInviteStatus.REVOKED])(
      "rejects revoking from %s",
      (status) => {
        const invite = makeInviteWithStatus(status);

        expect(() => invite.revoke()).toThrow(
          "Only a pending invite can be revoked.",
        );
      },
    );
  });

  describe("reissue", () => {
    it("updates token, expiry, and role on a pending invite", () => {
      const invite = CampaignInvite.create(validProps);
      const newExpiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);

      invite.reissue(
        "new-hash",
        newExpiresAt,
        "OBSERVER",
        validProps.invitedByUserId,
      );

      expect(invite.TokenHash).toBe("new-hash");
      expect(invite.ExpiresAt).toBe(newExpiresAt);
      expect(invite.Role).toBe("OBSERVER");
      expect(invite.Status).toBe(CampaignInviteStatus.PENDING);
    });

    it("records the resending member as the inviter", () => {
      const invite = CampaignInvite.create(validProps);
      const resender = UserId.create();

      invite.reissue("new-hash", validProps.expiresAt, "PLAYER", resender);

      expect(invite.InvitedByUserId.equals(resender)).toBe(true);
    });

    it("allows reissuing an expired-but-still-PENDING invite", () => {
      const invite = CampaignInvite.create({
        ...validProps,
        expiresAt: new Date(Date.now() - 1000),
      });
      const newExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

      invite.reissue(
        "new-hash",
        newExpiresAt,
        "PLAYER",
        validProps.invitedByUserId,
      );

      expect(invite.isExpired()).toBe(false);
      expect(invite.isPending()).toBe(true);
    });

    it.each([CampaignInviteStatus.ACCEPTED, CampaignInviteStatus.REVOKED])(
      "rejects reissuing from %s",
      (status) => {
        const invite = makeInviteWithStatus(status);

        expect(() =>
          invite.reissue(
            "new-hash",
            validProps.expiresAt,
            "PLAYER",
            validProps.invitedByUserId,
          ),
        ).toThrow("Only a pending invite can be reissued.");
      },
    );
  });
});

function makeInviteWithStatus(status: CampaignInviteStatus): CampaignInvite {
  return CampaignInvite.rehydrate({
    id: CampaignInviteId.create(),
    ...validProps,
    status,
    acceptedAt: status === CampaignInviteStatus.ACCEPTED ? new Date() : null,
    createdAt: new Date("2024-01-01T00:00:00Z"),
    updatedAt: new Date("2024-01-01T00:00:00Z"),
  });
}

describe("CampaignInvite expiry boundary (injected now)", () => {
  const expiresAt = new Date("2026-08-04T12:00:00.000Z");
  const before = new Date(expiresAt.getTime() - 1);
  const boundaryInvite = () =>
    CampaignInvite.create({ ...validProps, expiresAt });

  it("is pending one millisecond before expiresAt", () => {
    expect(boundaryInvite().isExpired(before)).toBe(false);
    expect(boundaryInvite().isPending(before)).toBe(true);
  });

  it("is expired AT expiresAt", () => {
    expect(boundaryInvite().isExpired(expiresAt)).toBe(true);
    expect(boundaryInvite().isPending(expiresAt)).toBe(false);
  });

  it("cannot be accepted AT expiresAt", () => {
    const invite = boundaryInvite();

    expect(() => invite.accept(expiresAt)).toThrow(
      "Only a pending, non-expired invite can be accepted.",
    );
    expect(invite.Status).toBe(CampaignInviteStatus.PENDING);
    expect(invite.AcceptedAt).toBeNull();
  });

  it("stamps the injected instant when accepted in time", () => {
    const invite = boundaryInvite();

    invite.accept(before);

    expect(invite.Status).toBe(CampaignInviteStatus.ACCEPTED);
    expect(invite.AcceptedAt).toBe(before);
    expect(invite.UpdatedAt).toBe(before);
  });

  it("can still be revoked or reissued once expired", () => {
    const after = new Date(expiresAt.getTime() + 1);
    const later = new Date(expiresAt.getTime() + 60_000);
    const reissued = boundaryInvite();

    reissued.reissue(
      "new-hash",
      later,
      "PLAYER",
      validProps.invitedByUserId,
      after,
    );

    expect(reissued.isPending(after)).toBe(true);
    expect(reissued.UpdatedAt).toBe(after);

    const revoked = boundaryInvite();

    revoked.revoke(after);

    expect(revoked.Status).toBe(CampaignInviteStatus.REVOKED);
    expect(revoked.UpdatedAt).toBe(after);
  });
});
