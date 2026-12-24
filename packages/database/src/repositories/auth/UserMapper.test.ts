import { describe, expect, it } from "vitest";
import { User, UserRole } from "@campaignos/domain";
import type { User as PrismaUser } from "../../generated/prisma/client";
import { encryptEmail, hashEmailForLookup } from "../../crypto/emailCrypto";
import { UserMapper } from "./UserMapper";

describe("UserMapper", () => {
  it("maps a persistence record to a domain user", () => {
    const sessionsValidFrom = new Date("2024-01-01T00:00:00Z");
    const record: PrismaUser = {
      id: "11111111-1111-1111-1111-111111111111",
      email: encryptEmail("user@example.com"),
      emailHash: hashEmailForLookup("user@example.com"),
      password: "hashed-password",
      campaignOsNumber: "000000001",
      role: "USER",
      displayName: "user",
      avatarUrl: null,
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: null,
      deletedAt: null,
      bannedAt: null,
      sessionsValidFrom,
      createdAt: new Date("2024-01-01T00:00:00Z"),
      updatedAt: new Date("2024-02-01T00:00:00Z"),
    };

    const user = UserMapper.toDomain(record);

    expect(user.Id.toString()).toBe(record.id);
    expect(user.Email).toBe("user@example.com");
    expect(user.Password).toBe(record.password);
    expect(user.Role).toBe(UserRole.USER);
    expect(user.BannedAt).toBeNull();
    expect(user.SessionsValidFrom).toEqual(sessionsValidFrom);
    expect(user.CreatedAt).toEqual(record.createdAt);
    expect(user.UpdatedAt).toEqual(record.updatedAt);
  });

  it("maps a banned SysAdmin persistence record", () => {
    const bannedAt = new Date("2024-03-01T00:00:00Z");
    const record: PrismaUser = {
      id: "11111111-1111-1111-1111-111111111111",
      email: encryptEmail("admin@example.com"),
      emailHash: hashEmailForLookup("admin@example.com"),
      password: "hashed-password",
      campaignOsNumber: "000000002",
      role: "SYSADMIN",
      displayName: "admin",
      avatarUrl: null,
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: null,
      deletedAt: null,
      bannedAt,
      sessionsValidFrom: new Date("2024-01-01T00:00:00Z"),
      createdAt: new Date("2024-01-01T00:00:00Z"),
      updatedAt: new Date("2024-02-01T00:00:00Z"),
    };

    const user = UserMapper.toDomain(record);

    expect(user.Role).toBe(UserRole.SYSADMIN);
    expect(user.BannedAt).toEqual(bannedAt);
  });

  it("maps a domain user to a persistence shape", () => {
    const user = User.create({
      email: "user@example.com",
      password: "secret1-long-enough",
      campaignOsNumber: "000000003",
    });

    const record = UserMapper.toPersistence(user);

    // email is asserted separately (decrypted) rather than folded into the
    // toEqual below: it's AES-256-GCM ciphertext with a random nonce, so it
    // never equals a fixed literal across runs.
    expect(record.email).not.toBe("user@example.com");
    expect(record.emailHash).toBe(hashEmailForLookup("user@example.com"));

    expect({ ...record, email: undefined, emailHash: undefined }).toEqual({
      id: user.Id.toString(),
      email: undefined,
      emailHash: undefined,
      password: "secret1-long-enough",
      campaignOsNumber: "000000003",
      role: UserRole.USER,
      bannedAt: null,
      displayName: "user",
      avatarUrl: null,
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: null,
      deletedAt: null,
      sessionsValidFrom: user.SessionsValidFrom,
    });
  });
});
