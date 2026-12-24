import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { hashSync, genSaltSync, compare } from "bcrypt-ts";

vi.mock("bcrypt-ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("bcrypt-ts")>();
  return { ...actual, compare: vi.fn(actual.compare) };
});
import {
  AdminInvite,
  AdminInviteRepository,
  AuthenticationError,
  NotFoundError,
  User,
  UserId,
  UserRepository,
  ValidationError,
} from "@campaignos/domain";
import {
  AuthenticationService,
  LOGIN_RESPONSE_FLOOR_MS,
  LOGIN_FLOOR_COMPARE_MS,
  calibrateLoginResponseFloor,
} from "./AuthenticationService";
import { JWT_SECRET } from "../../../config/env";
import { MIN_RESPONSE_MS } from "../../../shared/responseFloor";

const INVITE_TOKEN = "valid-invite-token";

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function makeRepository(): UserRepository {
  return {
    findById: vi.fn(),
    findByEmail: vi.fn(),
    existsByEmail: vi.fn(),
    findByCampaignOsNumber: vi.fn(),
    // Resolved false by default so register()'s generate-check-retry loop
    // succeeds on its first draw in tests that don't care about collisions.
    existsByCampaignOsNumber: vi.fn().mockResolvedValue(false),
    create: vi.fn(),
    update: vi.fn().mockResolvedValue(undefined),
    recordSuccessfulLogin: vi.fn().mockResolvedValue(undefined),
    // Resolved rather than a bare vi.fn(): login fires the failed-attempt
    // write without awaiting it and attaches a .catch, which a mock returning
    // undefined would break — see the not-on-the-critical-path tests below.
    registerFailedLogin: vi.fn().mockResolvedValue(undefined),
    listPaginated: vi.fn(),
  };
}

function makeAdminInviteRepository(): AdminInviteRepository {
  return {
    findById: vi.fn(),
    findByTokenHash: vi.fn(),
    findPendingByEmail: vi.fn(),
    listAll: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    acceptAndCreateUser: vi.fn(),
  };
}

function makePendingInvite(email: string): AdminInvite {
  return AdminInvite.create({
    email,
    tokenHash: hashToken(INVITE_TOKEN),
    invitedByUserId: UserId.create(),
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  });
}

describe("AuthenticationService", () => {
  let repository: UserRepository;
  let adminInviteRepository: AdminInviteRepository;
  let service: AuthenticationService;

  beforeEach(() => {
    repository = makeRepository();
    adminInviteRepository = makeAdminInviteRepository();
    service = new AuthenticationService(repository, adminInviteRepository);
  });

  describe("register", () => {
    it("rejects an empty password before looking up the invite", async () => {
      await expect(
        service.register({
          email: "new@example.com",
          password: "",
          inviteToken: INVITE_TOKEN,
        }),
      ).rejects.toThrow(ValidationError);
      expect(adminInviteRepository.findByTokenHash).not.toHaveBeenCalled();
    });

    it("rejects a password shorter than the minimum before looking up the invite", async () => {
      await expect(
        service.register({
          email: "new@example.com",
          password: "abc",
          inviteToken: INVITE_TOKEN,
        }),
      ).rejects.toThrow(ValidationError);
      expect(adminInviteRepository.findByTokenHash).not.toHaveBeenCalled();
    });

    it("rejects an invalid or expired invite token", async () => {
      vi.mocked(adminInviteRepository.findByTokenHash).mockResolvedValue(null);

      await expect(
        service.register({
          email: "new@example.com",
          password: "secret1-long-enough",
          inviteToken: "bogus-token",
        }),
      ).rejects.toThrow(NotFoundError);
      expect(repository.create).not.toHaveBeenCalled();
      expect(adminInviteRepository.acceptAndCreateUser).not.toHaveBeenCalled();
    });

    it("rejects when the submitted email doesn't match the invite's email", async () => {
      const invite = makePendingInvite("invited@example.com");
      vi.mocked(adminInviteRepository.findByTokenHash).mockResolvedValue(
        invite,
      );

      await expect(
        service.register({
          email: "someone-else@example.com",
          password: "secret1-long-enough",
          inviteToken: INVITE_TOKEN,
        }),
      ).rejects.toThrow(ValidationError);
      expect(adminInviteRepository.acceptAndCreateUser).not.toHaveBeenCalled();
    });

    it("creates the user with a hashed password via the invite's transactional accept, and returns a valid token", async () => {
      const invite = makePendingInvite("new@example.com");
      vi.mocked(adminInviteRepository.findByTokenHash).mockResolvedValue(
        invite,
      );

      const { token, user } = await service.register({
        email: "new@example.com",
        password: "secret1-long-enough",
        inviteToken: INVITE_TOKEN,
      });

      expect(user.Email).toBe("new@example.com");
      expect(user.Password).not.toBe("secret1-long-enough");
      expect(user.CampaignOsNumber).toMatch(/^\d{9}$/);
      expect(adminInviteRepository.acceptAndCreateUser).toHaveBeenCalledWith(
        invite.Id,
        invite.TokenHash,
        user,
      );

      const decoded = jwt.verify(token, JWT_SECRET) as { sub: string };
      expect(decoded.sub).toBe(user.Id.toString());
    });

    it("redraws a CampaignOS number when the first candidate is already taken", async () => {
      const invite = makePendingInvite("new@example.com");
      vi.mocked(adminInviteRepository.findByTokenHash).mockResolvedValue(
        invite,
      );
      vi.mocked(repository.existsByCampaignOsNumber)
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false);

      const { user } = await service.register({
        email: "new@example.com",
        password: "secret1-long-enough",
        inviteToken: INVITE_TOKEN,
      });

      expect(repository.existsByCampaignOsNumber).toHaveBeenCalledTimes(2);
      expect(user.CampaignOsNumber).toMatch(/^\d{9}$/);
    });
  });

  describe("login", () => {
    it("rejects an unknown email", async () => {
      vi.mocked(repository.findByEmail).mockResolvedValue(null);

      await expect(
        service.login({
          email: "nobody@example.com",
          password: "secret1-long-enough",
        }),
      ).rejects.toThrow(AuthenticationError);
    });

    it("still runs a bcrypt compare for an unknown email, to avoid a timing side-channel that would let callers enumerate accounts", async () => {
      vi.mocked(compare).mockClear();
      vi.mocked(repository.findByEmail).mockResolvedValue(null);

      await expect(
        service.login({
          email: "nobody@example.com",
          password: "secret1-long-enough",
        }),
      ).rejects.toThrow(AuthenticationError);

      expect(compare).toHaveBeenCalledTimes(1);
    });

    it("rejects an incorrect password", async () => {
      const hashed = hashSync("secret1-long-enough", genSaltSync(10));
      const user = User.create({ email: "user@example.com", password: hashed });
      vi.mocked(repository.findByEmail).mockResolvedValue(user);

      await expect(
        service.login({ email: user.Email, password: "wrong-password" }),
      ).rejects.toThrow(AuthenticationError);
    });

    it("returns a valid token on a correct password", async () => {
      const hashed = hashSync("secret1-long-enough", genSaltSync(10));
      const user = User.create({ email: "user@example.com", password: hashed });
      vi.mocked(repository.findByEmail).mockResolvedValue(user);

      const { token } = await service.login({
        email: user.Email,
        password: "secret1-long-enough",
      });

      const decoded = jwt.verify(token, JWT_SECRET) as { sub: string };
      expect(decoded.sub).toBe(user.Id.toString());
    });

    // The message is the generic one on purpose: saying "banned" would
    // confirm both that the address has an account and that the submitted
    // password was correct, which is exactly what every other branch here
    // goes out of its way not to reveal.
    it("rejects login for a banned account, even with the correct password", async () => {
      const hashed = hashSync("secret1-long-enough", genSaltSync(10));
      const user = User.create({ email: "user@example.com", password: hashed });
      user.ban();
      vi.mocked(repository.findByEmail).mockResolvedValue(user);

      await expect(
        service.login({ email: user.Email, password: "secret1-long-enough" }),
      ).rejects.toThrow("Invalid email or password.");
    });

    it("records the failed attempt and persists it", async () => {
      const hashed = hashSync("secret1-long-enough", genSaltSync(10));
      const user = User.create({ email: "user@example.com", password: hashed });
      vi.mocked(repository.findByEmail).mockResolvedValue(user);

      await expect(
        service.login({ email: user.Email, password: "wrong" }),
      ).rejects.toThrow("Invalid email or password.");

      // Persisted through the atomic, column-scoped repository operation, not
      // by writing back this request's copy of the whole row (which could
      // clobber a concurrent ban or password change).
      expect(repository.registerFailedLogin).toHaveBeenCalledWith(
        user.Id,
        expect.any(Number),
        expect.any(Number),
      );
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("clears the counters and stamps lastLoginAt on success", async () => {
      const hashed = hashSync("secret1-long-enough", genSaltSync(10));
      const user = User.create({ email: "user@example.com", password: hashed });
      user.registerFailedLogin(10, 60_000);
      vi.mocked(repository.findByEmail).mockResolvedValue(user);

      await service.login({
        email: user.Email,
        password: "secret1-long-enough",
      });

      expect(user.FailedLoginAttempts).toBe(0);
      expect(user.LastLoginAt).toBeInstanceOf(Date);
      // Column-scoped: this copy of the row predates the bcrypt compare, so a
      // whole-row write would undo a reset or ban committed meanwhile.
      expect(repository.recordSuccessfulLogin).toHaveBeenCalledWith(user);
      expect(repository.update).not.toHaveBeenCalled();
    });

    // A distinct "account locked" message would confirm the address exists,
    // undoing the DUMMY_PASSWORD_HASH timing defense above.
    it("rejects a locked account with the same message as a wrong password", async () => {
      const hashed = hashSync("secret1-long-enough", genSaltSync(10));
      const user = User.create({ email: "user@example.com", password: hashed });
      for (let i = 0; i < 10; i += 1) {
        user.registerFailedLogin(10, 60_000);
      }
      vi.mocked(repository.findByEmail).mockResolvedValue(user);

      // Even with the *correct* password.
      await expect(
        service.login({ email: user.Email, password: "secret1-long-enough" }),
      ).rejects.toThrow("Invalid email or password.");
    });

    // The identical error message equalizes *what* comes back; only the floor
    // equalizes *when*. Without it the unknown-email branch returns as soon as
    // the lookup misses, while a wrong password additionally writes a
    // failed-attempt row — a latency gap that enumerates accounts just as
    // effectively as a distinct message would. Fake timers drive the floor
    // deterministically instead of waiting real milliseconds.
    describe("response floor", () => {
      // Hashed once, outside the fake-timer block, because bcrypt is slow.
      const hashed = hashSync("secret1-long-enough", genSaltSync(10));

      beforeEach(() => {
        vi.useFakeTimers();
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      // Lets every awaited step (lookup, compare) drain without moving the
      // clock, then checks the call is still pending — and that it resolves
      // the moment the floor elapses.
      async function expectHeldUntilFloor(
        promise: Promise<unknown>,
      ): Promise<void> {
        let settled = false;
        const observed = promise.then(
          () => {
            settled = true;
          },
          () => {
            settled = true;
          },
        );

        await vi.advanceTimersByTimeAsync(LOGIN_RESPONSE_FLOOR_MS - 1);
        expect(settled).toBe(false);

        await vi.advanceTimersByTimeAsync(1);
        await observed;
        expect(settled).toBe(true);
      }

      it("withholds the response until the floor elapses for an unknown email", async () => {
        vi.mocked(repository.findByEmail).mockResolvedValue(null);

        await expectHeldUntilFloor(
          service.login({
            email: "nobody@example.com",
            password: "secret1-long-enough",
          }),
        );
      });

      it("withholds the response until the floor elapses for a wrong password", async () => {
        const user = User.create({
          email: "user@example.com",
          password: hashed,
        });
        vi.mocked(repository.findByEmail).mockResolvedValue(user);

        await expectHeldUntilFloor(
          service.login({ email: user.Email, password: "wrong-password" }),
        );
      });

      // Holding only the failures would swap one oracle for another: a fast
      // response would then mean "that password was right".
      it("withholds the response until the floor elapses on success", async () => {
        const user = User.create({
          email: "user@example.com",
          password: hashed,
        });
        vi.mocked(repository.findByEmail).mockResolvedValue(user);

        await expectHeldUntilFloor(
          service.login({
            email: user.Email,
            password: "secret1-long-enough",
          }),
        );
      });

      // The regression test for the round-2 finding. The failed-attempt write
      // was the one piece of work that happened for a known address and not
      // for an unknown one, and it was *awaited* inside the measured window,
      // so its duration was a direct "this address has an account" signal
      // whenever the floor failed to cover the window (which, with a bcrypt
      // compare in it, was always).
      //
      // A repository whose update never settles makes the property testable
      // without measuring anything: if the response still comes back on the
      // floor, nothing in the window is waiting for that write. Against the
      // awaited version this test hangs until vitest kills it.
      it("does not wait for the failed-attempt write before responding", async () => {
        const user = User.create({
          email: "user@example.com",
          password: hashed,
        });
        vi.mocked(repository.findByEmail).mockResolvedValue(user);
        vi.mocked(repository.registerFailedLogin).mockReturnValue(
          new Promise<void>(() => {}),
        );

        await expectHeldUntilFloor(
          service.login({ email: user.Email, password: "wrong-password" }),
        );

        // Still issued — taken off the critical path, not dropped.
        expect(repository.registerFailedLogin).toHaveBeenCalledWith(
          user.Id,
          expect.any(Number),
          expect.any(Number),
        );
      });

      // A rejected write must not surface as an unhandled rejection (which
      // takes the process down) nor change what the caller sees: the response
      // is the same string, on the same floor, as a write that succeeded.
      it("swallows a failed-attempt write that rejects", async () => {
        const user = User.create({
          email: "user@example.com",
          password: hashed,
        });
        const consoleError = vi
          .spyOn(console, "error")
          .mockImplementation(() => {});
        vi.mocked(repository.findByEmail).mockResolvedValue(user);
        vi.mocked(repository.registerFailedLogin).mockRejectedValue(
          new Error("db down"),
        );

        await expectHeldUntilFloor(
          service.login({ email: user.Email, password: "wrong-password" }),
        );

        expect(consoleError).toHaveBeenCalled();
        consoleError.mockRestore();
      });
    });

    /**
     * The floor is only a defense while it sits above the TOTAL cost of the
     * window it wraps — above the *differential* is not enough, because a
     * floor that has already elapsed never sleeps and therefore equalizes
     * nothing. Login's total is dominated by the unconditional bcrypt compare,
     * so the constant has to be measured against that compare rather than
     * guessed. Real timers here on purpose: the point is what the clock
     * actually does.
     */
    describe("login response floor calibration", () => {
      it("sits above the compare it was calibrated on, so it can still sleep", () => {
        // Against the measurement the floor was built from, not a fresh one:
        // re-timing bcrypt here compared two samples taken at different
        // moments, and failed whenever the machine got busier in between.
        // The margin, not just "greater than": a floor that merely ties with
        // the compare is one scheduling hiccup away from being dead code
        // again. (At the MAX_LOGIN_RESPONSE_FLOOR_MS cap this would fail —
        // correctly: the floor could no longer cover the window there.)
        expect(LOGIN_FLOOR_COMPARE_MS).toBeGreaterThan(0);
        expect(LOGIN_RESPONSE_FLOOR_MS).toBeGreaterThanOrEqual(
          LOGIN_FLOOR_COMPARE_MS + MIN_RESPONSE_MS,
        );
      });

      it("takes the fastest probe, doubles it and adds the margin", () => {
        const samples = [90, 60];
        const { floorMs, compareMs } = calibrateLoginResponseFloor(() =>
          samples.shift()!,
        );

        expect(compareMs).toBe(60);
        expect(floorMs).toBe(Math.ceil(2 * 60 + MIN_RESPONSE_MS));
      });

      it("never sets the floor below the shared minimum", () => {
        expect(calibrateLoginResponseFloor(() => 0).floorMs).toBe(
          MIN_RESPONSE_MS,
        );
      });

      it("caps the floor on very slow hardware", () => {
        const { floorMs } = calibrateLoginResponseFloor(() => 1_000_000);

        expect(floorMs).toBeLessThan(1_000_000);
        expect(floorMs).toBe(
          calibrateLoginResponseFloor(() => 2_000_000).floorMs,
        );
      });
    });
  });
});
