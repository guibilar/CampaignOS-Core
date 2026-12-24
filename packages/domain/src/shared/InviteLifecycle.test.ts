import { describe, expect, it } from "vitest";
import { AdminInviteStatus } from "../adminInvite";
import { CampaignInviteStatus } from "../campaignInvite";
import { ValidationError } from "./errors";
import { InviteLifecycle } from "./InviteLifecycle";
import { InviteStatus } from "./InviteStatus";

const expiresAt = new Date("2026-08-04T12:00:00.000Z");
const before = new Date(expiresAt.getTime() - 1);
const after = new Date(expiresAt.getTime() + 1);

const settled = (status: InviteStatus) =>
  InviteLifecycle.rehydrate({
    status,
    tokenHash: "hash-1",
    expiresAt,
    acceptedAt: null,
  });

describe("InviteStatus", () => {
  it("is the one enum behind both invite status exports", () => {
    expect(AdminInviteStatus).toBe(InviteStatus);
    expect(CampaignInviteStatus).toBe(InviteStatus);
    expect(Object.entries(InviteStatus)).toEqual([
      ["PENDING", "PENDING"],
      ["ACCEPTED", "ACCEPTED"],
      ["REVOKED", "REVOKED"],
    ]);
  });
});

describe("InviteLifecycle", () => {
  it("starts pending with no acceptance", () => {
    const lifecycle = InviteLifecycle.pending("hash-1", expiresAt);

    expect(lifecycle.Status).toBe(InviteStatus.PENDING);
    expect(lifecycle.TokenHash).toBe("hash-1");
    expect(lifecycle.ExpiresAt).toBe(expiresAt);
    expect(lifecycle.AcceptedAt).toBeNull();
  });

  it("is pending until, and expired from, the expiry instant", () => {
    const lifecycle = InviteLifecycle.pending("hash-1", expiresAt);

    expect(lifecycle.isExpired(before)).toBe(false);
    expect(lifecycle.isPending(before)).toBe(true);
    expect(lifecycle.isExpired(expiresAt)).toBe(true);
    expect(lifecycle.isPending(expiresAt)).toBe(false);
    expect(lifecycle.isPending(after)).toBe(false);
  });

  it("accepts a live pending invite, stamping the given instant", () => {
    const lifecycle = InviteLifecycle.pending("hash-1", expiresAt);

    lifecycle.accept(before);

    expect(lifecycle.Status).toBe(InviteStatus.ACCEPTED);
    expect(lifecycle.AcceptedAt).toBe(before);
  });

  it("refuses to accept at the expiry instant and leaves the invite pending", () => {
    const lifecycle = InviteLifecycle.pending("hash-1", expiresAt);

    expect(() => lifecycle.accept(expiresAt)).toThrow(ValidationError);
    expect(() => lifecycle.accept(expiresAt)).toThrow(
      "Only a pending, non-expired invite can be accepted.",
    );
    expect(lifecycle.Status).toBe(InviteStatus.PENDING);
    expect(lifecycle.AcceptedAt).toBeNull();
  });

  it.each([InviteStatus.ACCEPTED, InviteStatus.REVOKED])(
    "refuses every transition out of %s",
    (status) => {
      const lifecycle = settled(status);

      expect(() => lifecycle.accept(before)).toThrow(
        "Only a pending, non-expired invite can be accepted.",
      );
      expect(() => lifecycle.revoke()).toThrow(
        "Only a pending invite can be revoked.",
      );
      expect(() => lifecycle.reissue("hash-2", expiresAt)).toThrow(
        "Only a pending invite can be reissued.",
      );
      expect(lifecycle.Status).toBe(status);
      expect(lifecycle.TokenHash).toBe("hash-1");
    },
  );

  it("revokes a pending invite, expired or not", () => {
    const lifecycle = InviteLifecycle.pending("hash-1", expiresAt);

    lifecycle.revoke();

    expect(lifecycle.Status).toBe(InviteStatus.REVOKED);
  });

  it("reissues an expired-but-pending invite back to life", () => {
    const lifecycle = InviteLifecycle.pending("hash-1", expiresAt);
    const later = new Date(after.getTime() + 60_000);

    lifecycle.reissue("hash-2", later);

    expect(lifecycle.TokenHash).toBe("hash-2");
    expect(lifecycle.ExpiresAt).toBe(later);
    expect(lifecycle.isPending(after)).toBe(true);
  });
});
