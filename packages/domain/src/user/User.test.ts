import { describe, expect, it, vi } from "vitest";
import { CAMPAIGN_OS_NUMBER_LENGTH, User } from "./User";
import { UserId } from "./UserId";
import { UserRole } from "./UserRole";
import { ValidationError } from "../shared";

const validProps = {
  email: "user@example.com",
  password: "secret1-long-enough",
};

describe("User", () => {
  it("creates a user with a fresh id and timestamps", () => {
    const user = User.create(validProps);

    expect(user.Email).toBe(validProps.email);
    expect(user.Password).toBe(validProps.password);
    expect(user.Role).toBe(UserRole.USER);
    expect(user.BannedAt).toBeNull();
    expect(user.SessionsValidFrom).toBeInstanceOf(Date);
    expect(user.CreatedAt).toBeInstanceOf(Date);
    expect(user.UpdatedAt).toBeInstanceOf(Date);
  });

  it("creates a SysAdmin when role is passed explicitly", () => {
    const user = User.create({ ...validProps, role: UserRole.SYSADMIN });

    expect(user.Role).toBe(UserRole.SYSADMIN);
    expect(user.isSysAdmin()).toBe(true);
  });

  it("rehydrates preserving the given id and timestamps", () => {
    const id = UserId.create();
    const createdAt = new Date("2024-01-01T00:00:00Z");
    const updatedAt = new Date("2024-02-01T00:00:00Z");
    const sessionsValidFrom = new Date("2024-01-15T00:00:00Z");

    const user = User.rehydrate({
      id,
      email: validProps.email,
      password: validProps.password,
      campaignOsNumber: "000000001",
      role: UserRole.USER,
      displayName: "Rehydrated",
      avatarUrl: null,
      bannedAt: null,
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: null,
      deletedAt: null,
      sessionsValidFrom,
      createdAt,
      updatedAt,
    });

    expect(user.Id.equals(id)).toBe(true);
    expect(user.CreatedAt).toBe(createdAt);
    expect(user.UpdatedAt).toBe(updatedAt);
    expect(user.SessionsValidFrom).toBe(sessionsValidFrom);
  });

  it.each(["", "   "])("rejects an empty email %j", (email) => {
    expect(() => User.create({ ...validProps, email })).toThrow(
      "Email cannot be empty.",
    );
  });

  it("rejects an email longer than 255 characters", () => {
    const email = `${"a".repeat(250)}@a.com`;

    expect(() => User.create({ ...validProps, email })).toThrow(
      "Email cannot exceed 255 characters.",
    );
  });

  it.each(["not-an-email", "missing-at.com", "no-domain@"])(
    "rejects a malformed email %j",
    (email) => {
      expect(() => User.create({ ...validProps, email })).toThrow(
        "Email format is invalid.",
      );
    },
  );

  it.each(["", "   "])("rejects an empty password %j", (password) => {
    expect(() => User.create({ ...validProps, password })).toThrow(
      "Password cannot be empty.",
    );
  });

  it("rejects a password shorter than the minimum", () => {
    expect(() => User.create({ ...validProps, password: "abc" })).toThrow(
      "Password must be at least 12 characters long.",
    );
  });

  it("rejects a password longer than 72 bytes", () => {
    expect(() =>
      User.create({ ...validProps, password: "a".repeat(73) }),
    ).toThrow("Password cannot exceed 72 bytes.");
  });

  it("changes the email and bumps updatedAt", () => {
    const user = User.create(validProps);
    const before = user.UpdatedAt;

    // Real timers can tie in the same millisecond on a fast run — advance
    // the clock deterministically instead of racing a real setTimeout.
    vi.useFakeTimers();
    vi.setSystemTime(new Date(before.getTime() + 1));
    try {
      user.changeEmail("new@example.com");
    } finally {
      vi.useRealTimers();
    }

    expect(user.Email).toBe("new@example.com");
    expect(user.UpdatedAt.getTime()).toBeGreaterThan(before.getTime());
  });

  it("rejects changing to an invalid email", () => {
    const user = User.create(validProps);

    expect(() => user.changeEmail("invalid")).toThrow(ValidationError);
  });

  it("normalizes email casing and surrounding whitespace so two differently-cased addresses can't both register", () => {
    const user = User.create({ ...validProps, email: "  User@Example.com  " });

    expect(user.Email).toBe("user@example.com");
  });

  it("normalizes casing on changeEmail too", () => {
    const user = User.create(validProps);

    user.changeEmail("New@Example.com");

    expect(user.Email).toBe("new@example.com");
  });

  describe("ban / unban / isBanned", () => {
    it("is not banned by default", () => {
      const user = User.create(validProps);

      expect(user.isBanned()).toBe(false);
      expect(user.BannedAt).toBeNull();
    });

    it("bans a user, setting bannedAt and bumping updatedAt", () => {
      const user = User.create(validProps);
      const before = user.UpdatedAt;

      vi.useFakeTimers();
      vi.setSystemTime(new Date(before.getTime() + 1));
      try {
        user.ban();
      } finally {
        vi.useRealTimers();
      }

      expect(user.isBanned()).toBe(true);
      expect(user.BannedAt).toBeInstanceOf(Date);
      expect(user.UpdatedAt.getTime()).toBeGreaterThan(before.getTime());
    });

    it("rejects banning an already-banned user", () => {
      const user = User.create(validProps);
      user.ban();

      expect(() => user.ban()).toThrow("This user is already banned.");
    });

    it("unbans a user, clearing bannedAt", () => {
      const user = User.create(validProps);
      user.ban();

      user.unban();

      expect(user.isBanned()).toBe(false);
      expect(user.BannedAt).toBeNull();
    });

    it("unban is a no-op when not banned", () => {
      const user = User.create(validProps);

      expect(() => user.unban()).not.toThrow();
      expect(user.isBanned()).toBe(false);
    });
  });

  describe("displayName", () => {
    it("defaults to the email's local part", () => {
      const user = User.create({
        email: "Ada.Lovelace@Example.com",
        password: "secret1-long-enough",
      });

      expect(user.DisplayName).toBe("ada.lovelace");
    });

    // An address's local part may be longer than a display name is allowed
    // to be. Without truncation, registering with a long address fails with
    // a complaint about a field the user never filled in.
    it("truncates a default derived from an over-long address", () => {
      const localPart = "a".repeat(70);
      const user = User.create({
        ...validProps,
        email: `${localPart}@example.com`,
      });

      expect(user.DisplayName).toHaveLength(60);
    });

    it("still rejects an over-long name the user typed themselves", () => {
      expect(() =>
        User.create({ ...validProps, displayName: "a".repeat(61) }),
      ).toThrow("Display name cannot exceed 60 characters.");
    });

    it("uses an explicit display name when given one", () => {
      const user = User.create({ ...validProps, displayName: "  Ada  " });

      expect(user.DisplayName).toBe("Ada");
    });

    it.each(["", "   "])("rejects an empty display name %j", (displayName) => {
      expect(() => User.create({ ...validProps, displayName })).toThrow(
        "Display name cannot be empty.",
      );
    });

    it("rejects a display name over 60 characters", () => {
      expect(() =>
        User.create({ ...validProps, displayName: "a".repeat(61) }),
      ).toThrow("Display name cannot exceed 60 characters.");
    });

    // Two players may legitimately share a name; the id distinguishes them.
    it("allows two users to share a display name", () => {
      const one = User.create({ ...validProps, displayName: "Sam" });
      const two = User.create({
        ...validProps,
        email: "other@example.com",
        displayName: "Sam",
      });

      expect(one.DisplayName).toBe(two.DisplayName);
      expect(one.Id.equals(two.Id)).toBe(false);
    });
  });

  describe("changeProfile", () => {
    it("updates the display name and bumps updatedAt", () => {
      const user = User.create(validProps);
      const before = user.UpdatedAt;

      user.changeProfile({ displayName: "New Name" });

      expect(user.DisplayName).toBe("New Name");
      expect(user.UpdatedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
    });

    // The profile form and the avatar uploader share this method, so an
    // omitted key must not clobber the field the other one owns.
    it("leaves omitted fields untouched", () => {
      const user = User.create({ ...validProps, displayName: "Keep Me" });
      user.changeProfile({ avatarUrl: "/uploads/a.png" });

      expect(user.DisplayName).toBe("Keep Me");
      expect(user.AvatarUrl).toBe("/uploads/a.png");

      user.changeProfile({ displayName: "Renamed" });

      expect(user.AvatarUrl).toBe("/uploads/a.png");
    });

    it("removes an avatar when passed an explicit null", () => {
      const user = User.create({ ...validProps, avatarUrl: "/uploads/a.png" });

      user.changeProfile({ avatarUrl: null });

      expect(user.AvatarUrl).toBeNull();
    });

    it("rejects an invalid display name", () => {
      const user = User.create(validProps);

      expect(() => user.changeProfile({ displayName: "  " })).toThrow(
        "Display name cannot be empty.",
      );
    });

    it("accepts a same-origin /uploads/ avatar path", () => {
      const user = User.create(validProps);

      user.changeProfile({ avatarUrl: "/uploads/user-1/avatar.png" });

      expect(user.AvatarUrl).toBe("/uploads/user-1/avatar.png");
    });

    it("accepts an explicit null avatar", () => {
      const user = User.create({ ...validProps, avatarUrl: "/uploads/a.png" });

      user.changeProfile({ avatarUrl: null });

      expect(user.AvatarUrl).toBeNull();
    });

    it("rejects avatar URLs that aren't an uploaded image path", () => {
      const user = User.create(validProps);

      for (const bad of [
        "javascript:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "http://evil.example/x.png",
        "https://evil.example/x.png",
        "//evil.example/x.png",
        "/uploads/../../etc/passwd\n/uploads/ok.png",
      ]) {
        expect(() => user.changeProfile({ avatarUrl: bad })).toThrow(
          "Avatar must be an uploaded image path.",
        );
      }

      // The rejected writes must not have mutated the stored value.
      expect(user.AvatarUrl).toBeNull();
    });

    it("rejects an invalid avatar URL passed to create/constructor", () => {
      expect(() =>
        User.create({ ...validProps, avatarUrl: "http://evil.example/x.png" }),
      ).toThrow("Avatar must be an uploaded image path.");
    });

    // These all satisfy the /uploads/ prefix and the charset (the dot is a
    // legal filename char), so only the explicit `..`-segment guard rejects
    // them. Path traversal is a same-origin path-confusion vector, not XSS:
    // the value resolves outside the uploads directory.
    it("rejects avatar paths containing a `..` traversal segment", () => {
      const user = User.create(validProps);

      for (const bad of [
        "/uploads/../../etc/passwd",
        "/uploads/../secret.png",
        "/uploads/id/../../../x.png",
        "/uploads/..",
      ]) {
        // The shared guard names the traversal case specifically rather than
        // folding it into the generic pattern message, which is what the
        // private copy this replaced used to do.
        expect(() => user.changeProfile({ avatarUrl: bad })).toThrow(
          "Avatar URL must not contain '..'.",
        );
      }

      // A doubled dot that is not its own segment is a legal filename.
      user.changeProfile({ avatarUrl: "/uploads/id/my..avatar.png" });
      expect(user.AvatarUrl).toBe("/uploads/id/my..avatar.png");
    });
  });

  describe("re-authentication lockout", () => {
    const MAX = 3;
    const LOCKOUT_MS = 60_000;
    const t0 = new Date("2026-05-01T12:00:00Z");

    it("grants and counts claims up to the threshold, the last arming the lock", () => {
      const user = User.create(validProps);

      expect(user.claimReauthAttempt(MAX, LOCKOUT_MS, t0)).toBe(true);
      expect(user.claimReauthAttempt(MAX, LOCKOUT_MS, t0)).toBe(true);
      expect(user.isReauthLockedOut(t0)).toBe(false);
      expect(user.claimReauthAttempt(MAX, LOCKOUT_MS, t0)).toBe(true);

      expect(user.FailedReauthAttempts).toBe(MAX);
      expect(user.ReauthLockedUntil).toEqual(
        new Date(t0.getTime() + LOCKOUT_MS),
      );
      expect(user.isReauthLockedOut(t0)).toBe(true);
    });

    it("refuses a claim while locked without extending the lock", () => {
      const user = User.create(validProps);
      for (let i = 0; i < MAX; i += 1)
        user.claimReauthAttempt(MAX, LOCKOUT_MS, t0);
      const until = user.ReauthLockedUntil;

      const later = new Date(t0.getTime() + 1_000);
      expect(user.claimReauthAttempt(MAX, LOCKOUT_MS, later)).toBe(false);
      expect(user.FailedReauthAttempts).toBe(MAX);
      expect(user.ReauthLockedUntil).toEqual(until);
    });

    it("starts a fresh streak once the lock has expired", () => {
      const user = User.create(validProps);
      for (let i = 0; i < MAX; i += 1)
        user.claimReauthAttempt(MAX, LOCKOUT_MS, t0);

      const after = new Date(t0.getTime() + LOCKOUT_MS + 1);
      expect(user.claimReauthAttempt(MAX, LOCKOUT_MS, after)).toBe(true);
      expect(user.FailedReauthAttempts).toBe(1);
      expect(user.ReauthLockedUntil).toBeNull();
    });

    it("is independent of login's lockout in both directions", () => {
      const user = User.create(validProps);
      for (let i = 0; i < MAX; i += 1)
        user.registerFailedLogin(MAX, LOCKOUT_MS);
      expect(user.isLockedOut()).toBe(true);
      expect(user.isReauthLockedOut()).toBe(false);
      expect(user.claimReauthAttempt(MAX, LOCKOUT_MS)).toBe(true);

      user.clearReauthAttempts();
      expect(user.FailedReauthAttempts).toBe(0);
      expect(user.isLockedOut()).toBe(true);
    });

    it("starts with no failed re-auths", () => {
      const created = User.create(validProps);
      expect(created.FailedReauthAttempts).toBe(0);
      expect(created.ReauthLockedUntil).toBeNull();
    });
  });

  describe("failed-login lockout", () => {
    const MAX_ATTEMPTS = 3;
    const LOCKOUT_MS = 60_000;

    it("is not locked out by default", () => {
      const user = User.create(validProps);

      expect(user.isLockedOut()).toBe(false);
      expect(user.FailedLoginAttempts).toBe(0);
      expect(user.LockedUntil).toBeNull();
    });

    it("counts failures without locking below the threshold", () => {
      const user = User.create(validProps);

      user.registerFailedLogin(MAX_ATTEMPTS, LOCKOUT_MS);
      user.registerFailedLogin(MAX_ATTEMPTS, LOCKOUT_MS);

      expect(user.FailedLoginAttempts).toBe(2);
      expect(user.isLockedOut()).toBe(false);
    });

    it("locks once the threshold is reached", () => {
      const user = User.create(validProps);

      for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
        user.registerFailedLogin(MAX_ATTEMPTS, LOCKOUT_MS);
      }

      expect(user.isLockedOut()).toBe(true);
      expect(user.LockedUntil).toBeInstanceOf(Date);
    });

    // Short window on purpose — a per-account lock is also a denial-of-
    // service lever for anyone who knows the address.
    it("stops being locked out once the window passes", () => {
      const user = User.create(validProps);
      for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
        user.registerFailedLogin(MAX_ATTEMPTS, LOCKOUT_MS);
      }

      const afterWindow = new Date(Date.now() + LOCKOUT_MS + 1);

      expect(user.isLockedOut(afterWindow)).toBe(false);
    });

    // Without this the counter only ever climbs, and the sole thing that
    // resets it — clearFailedLogins — runs on a *successful* login, which a
    // locked-out user cannot perform. One wrong password after the window
    // expired would then find the count still above the threshold and arm a
    // fresh lock, so anyone who knew the address could keep the account shut
    // indefinitely at one request per window.
    it("restarts the count at 1 once the previous lock has elapsed", () => {
      vi.useFakeTimers();

      try {
        const user = User.create(validProps);
        for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
          user.registerFailedLogin(MAX_ATTEMPTS, LOCKOUT_MS);
        }
        expect(user.isLockedOut()).toBe(true);

        vi.advanceTimersByTime(LOCKOUT_MS + 1);
        user.registerFailedLogin(MAX_ATTEMPTS, LOCKOUT_MS);

        expect(user.FailedLoginAttempts).toBe(1);
        expect(user.isLockedOut()).toBe(false);
        expect(user.LockedUntil).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("takes a full fresh run of failures to lock again after a lock elapses", () => {
      vi.useFakeTimers();

      try {
        const user = User.create(validProps);
        for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
          user.registerFailedLogin(MAX_ATTEMPTS, LOCKOUT_MS);
        }

        vi.advanceTimersByTime(LOCKOUT_MS + 1);
        for (let i = 0; i < MAX_ATTEMPTS - 1; i += 1) {
          user.registerFailedLogin(MAX_ATTEMPTS, LOCKOUT_MS);
          // Every attempt short of the threshold leaves the account usable.
          expect(user.isLockedOut()).toBe(false);
        }

        user.registerFailedLogin(MAX_ATTEMPTS, LOCKOUT_MS);
        expect(user.isLockedOut()).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });

    // The reset is keyed on a lock having elapsed, not on time passing: a
    // slow but uninterrupted guessing run must still reach the threshold.
    it("keeps counting while no lock has been served", () => {
      vi.useFakeTimers();

      try {
        const user = User.create(validProps);

        user.registerFailedLogin(MAX_ATTEMPTS, LOCKOUT_MS);
        vi.advanceTimersByTime(LOCKOUT_MS * 10);
        user.registerFailedLogin(MAX_ATTEMPTS, LOCKOUT_MS);

        expect(user.FailedLoginAttempts).toBe(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it("clears the counters on a successful sign-in", () => {
      const user = User.create(validProps);
      for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
        user.registerFailedLogin(MAX_ATTEMPTS, LOCKOUT_MS);
      }

      user.clearFailedLogins();

      expect(user.FailedLoginAttempts).toBe(0);
      expect(user.LockedUntil).toBeNull();
      expect(user.isLockedOut()).toBe(false);
    });

    it("records the last sign-in time", () => {
      const user = User.create(validProps);
      const at = new Date("2026-05-01T12:00:00Z");

      expect(user.LastLoginAt).toBeNull();
      user.recordLogin(at);

      expect(user.LastLoginAt).toBe(at);
    });
  });

  describe("markDeleted", () => {
    it("anonymizes the row rather than keeping the identity", () => {
      const user = User.create({ ...validProps, displayName: "Ada" });
      user.changeProfile({ avatarUrl: "/uploads/ada.png" });

      user.markDeleted();

      expect(user.isDeleted()).toBe(true);
      expect(user.DisplayName).toBe("Deleted user");
      expect(user.AvatarUrl).toBeNull();
      expect(user.Email).not.toContain("user@example.com");
      expect(user.Email).toContain("@deleted.invalid");
    });

    // Frees the address for re-registration through the plain unique
    // constraint, so no partial index is needed.
    it("gives each deleted account a distinct placeholder address", () => {
      const one = User.create(validProps);
      const two = User.create({ ...validProps, email: "other@example.com" });

      one.markDeleted();
      two.markDeleted();

      expect(one.Email).not.toBe(two.Email);
    });

    it("blanks the password so the account can't be signed into", () => {
      const user = User.create(validProps);

      user.markDeleted();

      expect(user.Password).toBe("");
    });

    it("bumps sessionsValidFrom so live tokens die immediately", () => {
      const user = User.create(validProps);
      const before = user.SessionsValidFrom;

      user.markDeleted();

      expect(user.SessionsValidFrom.getTime()).toBeGreaterThanOrEqual(
        before.getTime(),
      );
    });

    it("rejects deleting an already-deleted account", () => {
      const user = User.create(validProps);
      user.markDeleted();

      expect(() => user.markDeleted()).toThrow(
        "This account has already been deleted.",
      );
    });

    // CampaignMember.user resolves deleted users to render a tombstone, so
    // the anonymized row has to survive rehydration — its blanked password
    // would otherwise fail the live-account rules.
    it("rehydrates a deleted row despite its unusable password", () => {
      const user = User.create(validProps);
      user.markDeleted();

      const rehydrated = User.rehydrate({
        id: user.Id,
        email: user.Email,
        password: user.Password,
        campaignOsNumber: user.CampaignOsNumber,
        role: user.Role,
        displayName: user.DisplayName,
        avatarUrl: user.AvatarUrl,
        bannedAt: null,
        failedLoginAttempts: 0,
        lockedUntil: null,
        lastLoginAt: null,
        deletedAt: user.DeletedAt,
        sessionsValidFrom: user.SessionsValidFrom,
        createdAt: user.CreatedAt,
        updatedAt: user.UpdatedAt,
      });

      expect(rehydrated.isDeleted()).toBe(true);
      expect(rehydrated.DisplayName).toBe("Deleted user");
    });
  });

  describe("changePassword", () => {
    it("replaces the password and bumps sessionsValidFrom and updatedAt", () => {
      const user = User.create(validProps);
      const beforeChanged = user.SessionsValidFrom;
      const beforeUpdated = user.UpdatedAt;

      vi.useFakeTimers();
      vi.setSystemTime(new Date(beforeUpdated.getTime() + 1));
      try {
        user.changePassword("new-hashed-password");
      } finally {
        vi.useRealTimers();
      }

      expect(user.Password).toBe("new-hashed-password");
      expect(user.SessionsValidFrom.getTime()).toBeGreaterThan(
        beforeChanged.getTime(),
      );
      expect(user.UpdatedAt.getTime()).toBeGreaterThan(beforeUpdated.getTime());
    });
  });

  describe("revokeSessions", () => {
    // The lever logout pulls: sessions are stateless JWTs, so this is the
    // only thing that makes an already-issued token stop being honoured.
    it("bumps sessionsValidFrom and updatedAt without touching credentials", () => {
      const user = User.create(validProps);
      const beforeValidFrom = user.SessionsValidFrom;
      const beforeUpdated = user.UpdatedAt;

      vi.useFakeTimers();
      vi.setSystemTime(new Date(beforeUpdated.getTime() + 1));
      try {
        user.revokeSessions();
      } finally {
        vi.useRealTimers();
      }

      expect(user.SessionsValidFrom.getTime()).toBeGreaterThan(
        beforeValidFrom.getTime(),
      );
      expect(user.UpdatedAt.getTime()).toBeGreaterThan(beforeUpdated.getTime());
      expect(user.Password).toBe(validProps.password);
      expect(user.Email).toBe(validProps.email);
    });
  });

  describe("promoteToSysAdmin / isSysAdmin", () => {
    it("is not a SysAdmin by default", () => {
      const user = User.create(validProps);

      expect(user.isSysAdmin()).toBe(false);
    });

    it("promotes a user to SysAdmin", () => {
      const user = User.create(validProps);

      user.promoteToSysAdmin();

      expect(user.isSysAdmin()).toBe(true);
      expect(user.Role).toBe(UserRole.SYSADMIN);
    });
  });

  describe("campaignOsNumber", () => {
    it("defaults to a freshly generated number when omitted", () => {
      const user = User.create(validProps);

      expect(user.CampaignOsNumber).toMatch(
        new RegExp(`^\\d{${CAMPAIGN_OS_NUMBER_LENGTH}}$`),
      );
    });

    it("accepts an explicitly supplied number", () => {
      const user = User.create({
        ...validProps,
        campaignOsNumber: "012345678",
      });

      expect(user.CampaignOsNumber).toBe("012345678");
    });

    it("rejects a number of the wrong length", () => {
      expect(() =>
        User.create({ ...validProps, campaignOsNumber: "123" }),
      ).toThrow(
        `CampaignOS number must be exactly ${CAMPAIGN_OS_NUMBER_LENGTH} digits.`,
      );
    });

    it("rejects a non-numeric value", () => {
      expect(() =>
        User.create({ ...validProps, campaignOsNumber: "abcdefghi" }),
      ).toThrow(
        `CampaignOS number must be exactly ${CAMPAIGN_OS_NUMBER_LENGTH} digits.`,
      );
    });
  });
});

describe("User.generateCampaignOsNumber", () => {
  it("generates a fixed-width digit string", () => {
    const value = User.generateCampaignOsNumber();

    expect(value).toMatch(new RegExp(`^\\d{${CAMPAIGN_OS_NUMBER_LENGTH}}$`));
  });

  it("generates different values across calls", () => {
    // Not a proof of uniqueness (it's randomly drawn, not sequential) —
    // just a sanity check that this isn't accidentally returning a constant.
    const values = new Set(
      Array.from({ length: 20 }, () => User.generateCampaignOsNumber()),
    );

    expect(values.size).toBeGreaterThan(1);
  });
});

describe("User.validatePlainPassword", () => {
  it("rejects empty, too-short, and too-long raw passwords", () => {
    expect(() => User.validatePlainPassword("")).toThrow(
      "Password cannot be empty.",
    );
    expect(() => User.validatePlainPassword("abc")).toThrow(
      "Password must be at least 12 characters long.",
    );
    expect(() => User.validatePlainPassword("a".repeat(73))).toThrow(
      "Password cannot exceed 72 bytes.",
    );
  });

  it("rejects a password within the 72-character limit but over 72 bytes once encoded", () => {
    // "é" is 2 bytes in UTF-8, so 72 of them is 144 bytes despite being 72 chars.
    expect(() => User.validatePlainPassword("é".repeat(72))).toThrow(
      "Password cannot exceed 72 bytes.",
    );
  });

  it("counts surrounding whitespace toward the 72-byte limit, since that is what gets hashed", () => {
    const padded = " ".repeat(10) + "a".repeat(62) + "SECRET1234";
    expect(() => User.validatePlainPassword(padded)).toThrow(
      "Password cannot exceed 72 bytes.",
    );
  });

  it("accepts a valid raw password", () => {
    expect(() =>
      User.validatePlainPassword("secret1-long-enough"),
    ).not.toThrow();
  });
});
