import {
  AdminInviteRepository,
  AuthenticationError,
  NotFoundError,
  User,
  UserRepository,
  ValidationError,
} from "@campaignos/domain";

import { compare, compareSync, genSaltSync, hash, hashSync } from "bcrypt-ts";
import jwt from "jsonwebtoken";

import { JWT_SECRET, LOCKOUT_ATTEMPTS, LOCKOUT_MS } from "../../../config/env";
import {
  enforceResponseFloor,
  MIN_RESPONSE_MS,
} from "../../../shared/responseFloor";
import { hashCredentialToken } from "../../../shared/credentialToken";

/**
 * One message for every failure mode a caller could otherwise use to probe
 * whether an address has an account: unknown email, wrong password, and
 * locked account all say exactly this.
 */
const INVALID_CREDENTIALS = "Invalid email or password.";

export interface RegisterDto {
  email: string;
  password: string;
  inviteToken: string;
  displayName?: string;
}

export interface LoginDto {
  email: string;
  password: string;
}

export interface AuthResult {
  token: string;
  user: User;
}

// A bcrypt.compare against a hash always costs roughly the same amount of
// time regardless of whether it matches. Comparing against this fixed dummy
// hash when no user exists keeps login's timing indistinguishable from the
// "wrong password" case, so response latency can't be used to enumerate
// which emails have accounts.
const DUMMY_PASSWORD_HASH = hashSync(
  "no-such-user-timing-safety",
  genSaltSync(10),
);

/**
 * Bound on how many times register() will draw and re-check a candidate
 * CampaignOS number before giving up. Collision odds against a 9-digit
 * space are astronomically low at any realistic user count, so hitting this
 * bound means something is actually broken (e.g. existsByCampaignOsNumber
 * itself failing) rather than bad luck.
 */
const MAX_CAMPAIGN_OS_NUMBER_ATTEMPTS = 10;

/**
 * Upper bound on the calibrated floor below, so a boot that happens to land on
 * a badly contended CPU cannot saddle every subsequent login with a multi-
 * second delay. If a machine is genuinely slow enough to hit this, the floor
 * stops covering the whole window and the *structural* half of the defense in
 * login() — no branch-dependent work inside the measured window — is what
 * still holds.
 */
const MAX_LOGIN_RESPONSE_FLOOR_MS = 1_000;

/**
 * The response floor login is held to, measured on this machine at boot
 * rather than written down as a constant.
 *
 * A floor only equalizes two branches when it sits above their TOTAL elapsed
 * time (see shared/responseFloor.ts). Login's total is dominated by one thing:
 * the bcrypt compare every branch runs, against the real hash or against
 * DUMMY_PASSWORD_HASH. Measured on this repo's hardware at cost factor 10 it
 * is 81-115ms per call — already at or above the shared 100ms floor before a
 * database round trip is added, which is how that floor came to never sleep at
 * all and mask nothing.
 *
 * A larger hard-coded number would fix it on this machine and rot on the next
 * one: bcrypt's cost is deliberately hardware-dependent, and raising the cost
 * factor (which we should, eventually) would silently kill the floor again
 * with no test failing. Measuring the actual compare at startup makes the
 * relationship hold by construction — the floor is always above the work it
 * has to hide, wherever this runs.
 *
 * Two probes and the *minimum* is taken: a sample can only be inflated by
 * scheduler noise, never deflated below the real cost, so the minimum is the
 * cleanest estimate. The 2x multiplier plus MIN_RESPONSE_MS covers the rest of
 * the window (the email lookup, the token signing) and the run-to-run jitter
 * of the compare itself, which is a third of its own cost.
 *
 * The cost is one extra bcrypt compare at import, in a module that already
 * pays for a hash at import, and the floor it yields on a login — 325ms
 * booting this repo's API — which is invisible next to what an unmasked
 * enumeration oracle costs.
 */
export function calibrateLoginResponseFloor(
  measureCompareMs: () => number = timeDummyCompare,
): { floorMs: number; compareMs: number } {
  let fastest = Number.POSITIVE_INFINITY;

  for (let probe = 0; probe < 2; probe += 1) {
    fastest = Math.min(fastest, measureCompareMs());
  }

  const calibrated = Math.ceil(2 * fastest + MIN_RESPONSE_MS);

  return {
    floorMs: Math.min(
      Math.max(calibrated, MIN_RESPONSE_MS),
      MAX_LOGIN_RESPONSE_FLOOR_MS,
    ),
    compareMs: fastest,
  };
}

function timeDummyCompare(): number {
  const startedAt = performance.now();
  compareSync("calibration-probe", DUMMY_PASSWORD_HASH);

  return performance.now() - startedAt;
}

const loginFloorCalibration = calibrateLoginResponseFloor();

export const LOGIN_RESPONSE_FLOOR_MS = loginFloorCalibration.floorMs;

/**
 * The compare cost LOGIN_RESPONSE_FLOOR_MS was derived from, measured at the
 * same moment. Exported so a test can check the floor against the work it was
 * sized for, rather than against a second measurement taken later on a
 * machine that may have got busier in between.
 */
export const LOGIN_FLOOR_COMPARE_MS = loginFloorCalibration.compareMs;

export class AuthenticationService {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly adminInviteRepository: AdminInviteRepository,
  ) {}

  async register(dto: RegisterDto): Promise<AuthResult> {
    // Must run against the raw input: User.create only ever sees the bcrypt
    // hash (always 60 chars), which passes the length rules for any input.
    User.validatePlainPassword(dto.password);

    const email = User.normalizeEmail(dto.email);

    const invite = await this.adminInviteRepository.findByTokenHash(
      hashCredentialToken(dto.inviteToken),
    );
    if (!invite || !invite.isPending()) {
      throw new NotFoundError("This invite is no longer valid.");
    }
    if (User.normalizeEmail(invite.Email) !== email) {
      throw new ValidationError(
        "This invite was sent to a different email address.",
      );
    }

    // The async hash, not hashSync: a synchronous bcrypt round holds the
    // event loop — every open WebSocket stream and in-flight request — for
    // its whole duration, on an endpoint reachable before authentication.
    const saltRounds = 10;
    const hashedPassword = await hash(dto.password, saltRounds);

    const user = User.create({
      email,
      password: hashedPassword,
      campaignOsNumber: await this.generateUniqueCampaignOsNumber(),
      displayName: dto.displayName,
    });

    // Delegated to the repository so the PENDING re-check and the User
    // insert happen in one transaction — closes the TOCTOU race a plain
    // read-then-write here couldn't. Drops the standalone existsByEmail
    // pre-check; the transaction's P2002 catch already covers it correctly
    // under concurrency.
    await this.adminInviteRepository.acceptAndCreateUser(
      invite.Id,
      invite.TokenHash,
      user,
    );

    const token = this.issueToken(user);

    return { token, user };
  }

  async login(dto: LoginDto): Promise<AuthResult> {
    // Taken before any branching so the floor in the finally below spans the
    // whole method. DUMMY_PASSWORD_HASH equalizes the bcrypt cost, but on its
    // own it does not equalize the writes layered on top of it: a failed
    // attempt against a *known* address additionally does an UPDATE, which an
    // unknown address skips. Without both defenses below, "no such account"
    // comes back measurably sooner than "wrong password" and the shared
    // INVALID_CREDENTIALS message is undone by the clock.
    const startedAt = Date.now();

    try {
      const user = await this.userRepository.findByEmail(
        User.normalizeEmail(dto.email),
      );

      // Still runs the comparison for a locked account, so a lockout can't be
      // detected by how fast the request comes back.
      // Async for the same event-loop reason as register's hash. Both branches
      // still run exactly one compare, so the timing equalization holds.
      const isMatch = await compare(
        dto.password,
        user ? user.Password : DUMMY_PASSWORD_HASH,
      );

      // A locked account fails with the *same* message as a wrong password.
      // Saying "this account is locked" would confirm the address exists,
      // which is exactly the leak DUMMY_PASSWORD_HASH above exists to close.
      if (user?.isLockedOut()) {
        throw new AuthenticationError(INVALID_CREDENTIALS);
      }

      if (!user || !isMatch) {
        if (user) {
          // Fired OFF the response's critical path, deliberately not awaited —
          // the same treatment, and for the same reason, that
          // PasswordResetService.requestReset gives its mail send.
          //
          // This UPDATE is the *only* work in this method that happens for one
          // branch and not the other, which makes its duration a direct
          // "this address has an account" signal. A latency floor can hide it
          // only while the floor sits above the whole window, and that is a
          // property of the machine (bcrypt's cost) rather than of the code —
          // see LOGIN_RESPONSE_FLOOR_MS. Taking the write out of the measured
          // window instead removes the differential itself: both branches now
          // await exactly one lookup and one bcrypt compare, so there is
          // nothing left for a slow enough machine to expose.
          //
          // Nothing is lost by not awaiting it. The caller is being told
          // "invalid credentials" either way, the lockout counter it feeds is
          // read on the *next* attempt (and is documented as the secondary
          // control behind the rate limiter in graphql/rateLimitGuard.ts), and
          // the row is written just as promptly — only the response no longer
          // waits for it. The .catch is mandatory: an unhandled rejection
          // would otherwise escape this scope and take the process down.
          //
          // Column-scoped and atomic in the repository rather than
          // update(user): the counter is bumped under a row lock, so
          // concurrent failures neither lose attempts nor overwrite a ban or
          // password change with this request's stale copy of the row.
          void this.userRepository
            .registerFailedLogin(user.Id, LOCKOUT_ATTEMPTS, LOCKOUT_MS)
            .catch((error) => {
              console.error(
                `Failed to persist a failed login attempt for user ${user.Id.toString()}`,
                error,
              );
            });
        }

        throw new AuthenticationError(INVALID_CREDENTIALS);
      }

      // Same message as every other failure. Naming the ban confirms both that
      // the address has an account and that the submitted password was right,
      // which is more than any other branch here gives away — the whole reason
      // DUMMY_PASSWORD_HASH and the shared INVALID_CREDENTIALS string exist.
      // A banned user has no route back in through this endpoint either way,
      // so the specific wording bought nothing.
      if (user.isBanned()) {
        throw new AuthenticationError(INVALID_CREDENTIALS);
      }

      user.clearFailedLogins();
      user.recordLogin();
      // Column-scoped, not update(user): this copy of the row predates the
      // bcrypt compare above, and a full write would put back a password,
      // ban, deletion or email change committed while it ran.
      await this.userRepository.recordSuccessfulLogin(user);

      const token = this.issueToken(user);

      return { token, user };
    } finally {
      // In finally so the successful branch is held to the same floor as the
      // failing ones. Holding only the failures would swap one oracle for
      // another: a fast response would then mean "correct password", which
      // is worse than what this closes. (The success branch is also the one
      // place a write is still awaited — clearing the counters and stamping
      // lastLoginAt — and this is what keeps that from showing.)
      //
      // Its own floor rather than the shared MIN_RESPONSE_MS: that value is
      // sized for requestReset's window, which has no bcrypt in it. Login's is
      // an order of magnitude longer, so the shared floor sat *below* the
      // total and never slept — the bug this argument exists to prevent
      // recurring.
      await enforceResponseFloor(startedAt, LOGIN_RESPONSE_FLOOR_MS);
    }
  }

  /**
   * Generates a candidate CampaignOS number and retries on collision, the
   * same generate-check-retry shape User.create's callers already use for
   * email. The actual race backstop is the DB's unique constraint plus the
   * P2002 catch in AdminInviteRepository.acceptAndCreateUser — this loop
   * only avoids the common case of handing that transaction a number it
   * already knows is taken.
   */
  private async generateUniqueCampaignOsNumber(): Promise<string> {
    for (
      let attempt = 0;
      attempt < MAX_CAMPAIGN_OS_NUMBER_ATTEMPTS;
      attempt += 1
    ) {
      const candidate = User.generateCampaignOsNumber();

      if (!(await this.userRepository.existsByCampaignOsNumber(candidate))) {
        return candidate;
      }
    }

    throw new Error(
      "Could not generate a unique CampaignOS number after multiple attempts.",
    );
  }

  /**
   * Public because it isn't only login/registration that mints a token:
   * changing a password bumps sessionsValidFrom and so invalidates the
   * caller's own session, which the account module repairs by re-issuing.
   */
  issueToken(user: User): string {
    // `iatMs` is a millisecond-resolution issued-at stamped alongside the
    // standard whole-second `iat` jwt.sign adds. Session revocation compares
    // the token's issued-at against the account's sessionsValidFrom; at
    // second resolution a token minted in the same wall-clock second as a
    // changePassword/changeEmail (both bump sessionsValidFrom) could slip
    // past the strict-less-than check and survive its full 8h life.
    // resolveSessionUser prefers this ms value when present.
    const payload = { sub: user.Id.toString(), iatMs: Date.now() };

    return jwt.sign(payload, JWT_SECRET, { expiresIn: "8h" });
  }
}
