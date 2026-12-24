import { describe, expect, it } from "vitest";
import { ValidationError } from "../shared";
import { UserId } from "../user";
import { EmailChangeRequest } from "./EmailChangeRequest";
import { EmailChangeRequestId } from "./EmailChangeRequestId";

const expiresAt = new Date("2026-08-04T12:00:00.000Z");
const before = new Date(expiresAt.getTime() - 1);
const after = new Date(expiresAt.getTime() + 1);

const props = {
  userId: UserId.create(),
  newEmail: "new@example.com",
  tokenHash: "hash-1",
  expiresAt,
};

describe("EmailChangeRequest", () => {
  it("creates an unused request", () => {
    const request = EmailChangeRequest.create(props);

    expect(request.NewEmail).toBe(props.newEmail);
    expect(request.TokenHash).toBe(props.tokenHash);
    expect(request.ExpiresAt).toBe(expiresAt);
    expect(request.UsedAt).toBeNull();
  });

  it("is valid until, and expired from, the expiry instant", () => {
    const request = EmailChangeRequest.create(props);

    expect(request.isExpired(before)).toBe(false);
    expect(request.isValid(before)).toBe(true);
    expect(request.isExpired(expiresAt)).toBe(true);
    expect(request.isValid(expiresAt)).toBe(false);
    expect(request.isValid(after)).toBe(false);
  });

  it("reads the real clock when no instant is given", () => {
    const live = EmailChangeRequest.create({
      ...props,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const dead = EmailChangeRequest.create({
      ...props,
      expiresAt: new Date(Date.now() - 1000),
    });

    expect(live.isValid()).toBe(true);
    expect(dead.isExpired()).toBe(true);
  });

  it("is not valid once used, even if not expired", () => {
    const request = EmailChangeRequest.rehydrate({
      id: EmailChangeRequestId.create(),
      ...props,
      usedAt: before,
      createdAt: before,
      updatedAt: before,
    });

    expect(request.isValid(before)).toBe(false);
    expect(() => request.reissue("b@example.com", "hash-2", after)).toThrow(
      ValidationError,
    );
    expect(() => request.reissue("b@example.com", "hash-2", after)).toThrow(
      "This confirmation link has already been used.",
    );
  });

  it("reissues an expired-but-unused request onto the same row", () => {
    const request = EmailChangeRequest.create(props);
    const later = new Date(after.getTime() + 60_000);

    request.reissue("b@example.com", "hash-2", later, after);

    expect(request.NewEmail).toBe("b@example.com");
    expect(request.TokenHash).toBe("hash-2");
    expect(request.ExpiresAt).toBe(later);
    expect(request.UpdatedAt).toBe(after);
    expect(request.isValid(after)).toBe(true);
  });
});
