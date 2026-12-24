import { describe, expect, it } from "vitest";
import { User, UserId, UserRole } from "@campaignos/domain";

import { resolveSessionUser, TokenClaims } from "./context";
import { resolveUsableAccount } from "./session";

function makeUser(
  overrides: {
    bannedAt?: Date | null;
    deletedAt?: Date | null;
    sessionsValidFrom?: Date;
  } = {},
): User {
  const createdAt = new Date("2024-01-01T00:00:00Z");

  return User.rehydrate({
    id: UserId.fromString("11111111-1111-1111-1111-111111111111"),
    email: "user@example.com",
    password: "hashed-password",
    campaignOsNumber: "000000001",
    role: UserRole.USER,
    displayName: "user",
    avatarUrl: null,
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
    deletedAt: overrides.deletedAt ?? null,
    bannedAt: overrides.bannedAt ?? null,
    sessionsValidFrom: overrides.sessionsValidFrom ?? createdAt,
    createdAt,
    updatedAt: createdAt,
  });
}

/** JWT `iat` is whole seconds since the epoch, not milliseconds. */
function claimsIssuedAt(date: Date): TokenClaims {
  return {
    sub: "11111111-1111-1111-1111-111111111111",
    issuedAt: Math.floor(date.getTime() / 1000),
  };
}

/**
 * The half of the answer that is about the account rather than the
 * credential. API tokens run this too — they carry their own revocation, but
 * a ban or a soft-delete has to disown every credential the account holds,
 * whatever kind it is.
 */
describe("resolveUsableAccount", () => {
  it("returns the user when nothing disowns the account", () => {
    const user = makeUser();

    expect(resolveUsableAccount(user)).toBe(user);
  });

  it("returns null when there is no user row", () => {
    expect(resolveUsableAccount(null)).toBeNull();
  });

  it("returns null for a banned account", () => {
    expect(resolveUsableAccount(makeUser({ bannedAt: new Date() }))).toBeNull();
  });

  it("returns null for a soft-deleted account", () => {
    expect(
      resolveUsableAccount(makeUser({ deletedAt: new Date() })),
    ).toBeNull();
  });

  it("ignores sessionsValidFrom, which is the JWT path's concern alone", () => {
    // An API token is meant to outlive a password change; only
    // resolveSessionUser compares against sessionsValidFrom.
    const user = makeUser({ sessionsValidFrom: new Date("2999-01-01") });

    expect(resolveUsableAccount(user)).toBe(user);
  });
});

describe("resolveSessionUser", () => {
  const sessionsValidFrom = new Date("2024-06-01T12:00:00.000Z");

  it("returns the user when the token was issued after sessionsValidFrom", () => {
    const user = makeUser({ sessionsValidFrom });
    const claims = claimsIssuedAt(new Date("2024-06-01T12:00:05.000Z"));

    expect(resolveSessionUser(user, claims)).toBe(user);
  });

  it("returns null when there is no user", () => {
    expect(resolveSessionUser(null, claimsIssuedAt(new Date()))).toBeNull();
  });

  it("returns null when there are no claims", () => {
    expect(resolveSessionUser(makeUser(), null)).toBeNull();
  });

  it("returns null for a banned user holding an otherwise valid token", () => {
    const user = makeUser({
      bannedAt: new Date("2024-06-02T00:00:00Z"),
      sessionsValidFrom,
    });
    const claims = claimsIssuedAt(new Date("2024-06-01T12:00:05.000Z"));

    expect(resolveSessionUser(user, claims)).toBeNull();
  });

  // Deleting bumps sessionsValidFrom too, so the iat check would usually
  // catch this. The explicit isDeleted rejection means a deleted account
  // stays unusable even if some future path forgets that bump.
  it("returns null for a soft-deleted user holding a valid token", () => {
    const user = makeUser({
      deletedAt: new Date("2024-06-02T00:00:00Z"),
      sessionsValidFrom,
    });
    const claims = claimsIssuedAt(new Date("2024-06-01T12:00:05.000Z"));

    expect(resolveSessionUser(user, claims)).toBeNull();
  });

  it("returns null for a user both banned and deleted", () => {
    const user = makeUser({
      bannedAt: new Date("2024-06-02T00:00:00Z"),
      deletedAt: new Date("2024-06-02T00:00:00Z"),
      sessionsValidFrom,
    });
    const claims = claimsIssuedAt(new Date("2024-06-01T12:00:05.000Z"));

    expect(resolveSessionUser(user, claims)).toBeNull();
  });

  it("returns null when the token predates sessionsValidFrom", () => {
    const user = makeUser({ sessionsValidFrom });
    const claims = claimsIssuedAt(new Date("2024-06-01T11:59:59.000Z"));

    expect(resolveSessionUser(user, claims)).toBeNull();
  });

  // The comparison floors sessionsValidFrom to the second on purpose. A
  // token minted in the same second as the change that produced it — the
  // one registration issues, and the one changePassword re-issues — must
  // survive, or the caller is logged out by their own successful request.
  it("keeps a token issued in the same second as the change", () => {
    const user = makeUser({
      sessionsValidFrom: new Date("2024-06-01T12:00:00.750Z"),
    });
    const claims = claimsIssuedAt(new Date("2024-06-01T12:00:00.000Z"));

    expect(resolveSessionUser(user, claims)).toBe(user);
  });

  it("rejects a token from the second before the change", () => {
    const user = makeUser({
      sessionsValidFrom: new Date("2024-06-01T12:00:00.750Z"),
    });
    const claims = claimsIssuedAt(new Date("2024-06-01T11:59:59.900Z"));

    expect(resolveSessionUser(user, claims)).toBeNull();
  });

  // Millisecond-resolution revocation. When the token carries issuedAtMs the
  // comparison happens at full ms precision, closing the sub-second window
  // the floored-second fallback above leaves open: a token minted even 1ms
  // before a changePassword/changeEmail (both bump sessionsValidFrom) is
  // revoked, while the token re-issued at exactly the bump instant survives.
  describe("millisecond-precision issued-at", () => {
    const validFrom = new Date("2024-06-01T12:00:00.500Z");

    /** Claims carrying a millisecond-resolution issued-at. */
    function claimsIssuedAtMs(ms: number): TokenClaims {
      return {
        sub: "11111111-1111-1111-1111-111111111111",
        // A coarse whole-second iat that, on its own, would floor into the
        // same second as validFrom and so pass the legacy check — proving
        // the ms path, not the fallback, is what decides these cases.
        issuedAt: Math.floor(validFrom.getTime() / 1000),
        issuedAtMs: ms,
      };
    }

    it("revokes a token whose iatMs is one millisecond before sessionsValidFrom", () => {
      const user = makeUser({ sessionsValidFrom: validFrom });
      const claims = claimsIssuedAtMs(validFrom.getTime() - 1);

      expect(resolveSessionUser(user, claims)).toBeNull();
    });

    it("accepts a token whose iatMs equals sessionsValidFrom (the re-issued token)", () => {
      const user = makeUser({ sessionsValidFrom: validFrom });
      const claims = claimsIssuedAtMs(validFrom.getTime());

      expect(resolveSessionUser(user, claims)).toBe(user);
    });

    it("accepts a token whose iatMs is after sessionsValidFrom", () => {
      const user = makeUser({ sessionsValidFrom: validFrom });
      const claims = claimsIssuedAtMs(validFrom.getTime() + 1);

      expect(resolveSessionUser(user, claims)).toBe(user);
    });

    // The ms comparison is strict enough to catch a same-second bypass that
    // the floored-second path would wave through: issuedAt floors into the
    // same second as validFrom, so the legacy check would accept, but the
    // real ms value predates the bump and must be revoked.
    it("revokes a same-second token via iatMs that the floored-second path would accept", () => {
      const user = makeUser({
        sessionsValidFrom: new Date("2024-06-01T12:00:00.750Z"),
      });
      const claims: TokenClaims = {
        sub: "11111111-1111-1111-1111-111111111111",
        issuedAt: Math.floor(
          new Date("2024-06-01T12:00:00.250Z").getTime() / 1000,
        ),
        issuedAtMs: new Date("2024-06-01T12:00:00.250Z").getTime(),
      };

      expect(resolveSessionUser(user, claims)).toBeNull();
    });

    // Legacy tokens (no iatMs) still take the floored-second path: a token
    // from the same second as the change is kept, matching pre-iatMs behavior
    // for tokens still in flight.
    it("falls back to the floored-second comparison when iatMs is absent", () => {
      const user = makeUser({
        sessionsValidFrom: new Date("2024-06-01T12:00:00.750Z"),
      });
      const legacyClaims = claimsIssuedAt(new Date("2024-06-01T12:00:00.000Z"));

      expect(legacyClaims.issuedAtMs).toBeUndefined();
      expect(resolveSessionUser(user, legacyClaims)).toBe(user);
    });
  });
});
