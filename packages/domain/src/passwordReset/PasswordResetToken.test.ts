import { describe, expect, it } from "vitest";
import { PasswordResetToken } from "./PasswordResetToken";
import { PasswordResetTokenId } from "./PasswordResetTokenId";
import { UserId } from "../user";

const validProps = {
  userId: UserId.create(),
  tokenHash: "hash-1",
  expiresAt: new Date(Date.now() + 60 * 60 * 1000),
};

describe("PasswordResetToken", () => {
  it("creates an unused token with defaults", () => {
    const token = PasswordResetToken.create(validProps);

    expect(token.UserId.equals(validProps.userId)).toBe(true);
    expect(token.TokenHash).toBe(validProps.tokenHash);
    expect(token.UsedAt).toBeNull();
  });

  it("rehydrates preserving id and timestamps", () => {
    const id = PasswordResetTokenId.create();
    const createdAt = new Date("2024-01-01T00:00:00Z");
    const updatedAt = new Date("2024-02-01T00:00:00Z");

    const token = PasswordResetToken.rehydrate({
      id,
      ...validProps,
      usedAt: updatedAt,
      createdAt,
      updatedAt,
    });

    expect(token.Id.equals(id)).toBe(true);
    expect(token.UsedAt).toBe(updatedAt);
    expect(token.CreatedAt).toBe(createdAt);
    expect(token.UpdatedAt).toBe(updatedAt);
  });

  describe("isExpired / isValid", () => {
    it("is valid and not expired for a future expiresAt", () => {
      const token = PasswordResetToken.create(validProps);

      expect(token.isExpired()).toBe(false);
      expect(token.isValid()).toBe(true);
    });

    it("is expired and not valid once expiresAt has passed", () => {
      const token = PasswordResetToken.create({
        ...validProps,
        expiresAt: new Date(Date.now() - 1000),
      });

      expect(token.isExpired()).toBe(true);
      expect(token.isValid()).toBe(false);
    });

    it("is not valid once used, even if not expired", () => {
      const token = makeUsedToken();

      expect(token.isValid()).toBe(false);
    });
  });

  describe("use", () => {
    it("marks a valid token as used", () => {
      const token = PasswordResetToken.create(validProps);

      token.use();

      expect(token.UsedAt).not.toBeNull();
      expect(token.isValid()).toBe(false);
    });

    it("rejects using an expired token", () => {
      const token = PasswordResetToken.create({
        ...validProps,
        expiresAt: new Date(Date.now() - 1000),
      });

      expect(() => token.use()).toThrow("This reset link is no longer valid.");
    });

    it("rejects using an already-used token", () => {
      const token = makeUsedToken();

      expect(() => token.use()).toThrow("This reset link is no longer valid.");
    });
  });

  describe("reissue", () => {
    it("updates token and expiry on an unused token", () => {
      const token = PasswordResetToken.create(validProps);
      const newExpiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);

      token.reissue("new-hash", newExpiresAt);

      expect(token.TokenHash).toBe("new-hash");
      expect(token.ExpiresAt).toBe(newExpiresAt);
      expect(token.UsedAt).toBeNull();
    });

    it("allows reissuing an expired-but-unused token", () => {
      const token = PasswordResetToken.create({
        ...validProps,
        expiresAt: new Date(Date.now() - 1000),
      });
      const newExpiresAt = new Date(Date.now() + 60 * 60 * 1000);

      token.reissue("new-hash", newExpiresAt);

      expect(token.isExpired()).toBe(false);
      expect(token.isValid()).toBe(true);
    });

    it("rejects reissuing an already-used token", () => {
      const token = makeUsedToken();

      expect(() => token.reissue("new-hash", validProps.expiresAt)).toThrow(
        "This reset link has already been used.",
      );
    });
  });
});

function makeUsedToken(): PasswordResetToken {
  return PasswordResetToken.rehydrate({
    id: PasswordResetTokenId.create(),
    ...validProps,
    usedAt: new Date(),
    createdAt: new Date("2024-01-01T00:00:00Z"),
    updatedAt: new Date("2024-01-01T00:00:00Z"),
  });
}

describe("PasswordResetToken expiry boundary (injected now)", () => {
  const expiresAt = new Date("2026-08-04T12:00:00.000Z");
  const before = new Date(expiresAt.getTime() - 1);
  const boundaryToken = () =>
    PasswordResetToken.create({ ...validProps, expiresAt });

  it("is valid one millisecond before expiresAt", () => {
    expect(boundaryToken().isExpired(before)).toBe(false);
    expect(boundaryToken().isValid(before)).toBe(true);
  });

  it("is expired AT expiresAt", () => {
    expect(boundaryToken().isExpired(expiresAt)).toBe(true);
    expect(boundaryToken().isValid(expiresAt)).toBe(false);
  });

  it("cannot be used AT expiresAt", () => {
    const token = boundaryToken();

    expect(() => token.use(expiresAt)).toThrow(
      "This reset link is no longer valid.",
    );
    expect(token.UsedAt).toBeNull();
  });

  it("stamps the injected instant when used in time", () => {
    const token = boundaryToken();

    token.use(before);

    expect(token.UsedAt).toBe(before);
    expect(token.UpdatedAt).toBe(before);
  });
});
