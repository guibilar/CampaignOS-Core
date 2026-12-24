import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  DiceRoll,
  Session,
  SessionStatus,
  SessionVisibility,
  User,
} from "@campaignos/domain";
import { Mutation } from "./Mutation";
import type { GraphQLContext } from "../../../../graphql/context";
import type { DiceRollService } from "../../application/DiceRollService";
import type { SessionService } from "../../../sessions/application/SessionService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";
import { RequestCache } from "../../../../graphql/requestCache";
import type { RateLimiter } from "../../../../graphql/rateLimit";
import {
  DICE_ROLL_RATE_LIMIT,
  DICE_ROLL_RATE_WINDOW_MS,
} from "../../../../config/env";

function makeDiceRollService(): DiceRollService {
  return { rollDice: vi.fn() } as unknown as DiceRollService;
}

function makeSessionService(): SessionService {
  return {
    getSession: vi.fn(),
    listAttendeeUserIds: vi.fn().mockResolvedValue([]),
  } as unknown as SessionService;
}

function makeCampaignMemberService(): CampaignMemberService {
  return { getMembership: vi.fn() } as unknown as CampaignMemberService;
}

/**
 * An allow-everything limiter by default; the throttling test below swaps in
 * one that refuses. `consume` is recorded so the bucket shape can be asserted
 * — a bucket keyed on the wrong value is a bucket that throttles nothing.
 */
function makeRateLimiter(allowed = true): RateLimiter {
  return {
    consume: vi
      .fn()
      .mockResolvedValue({ allowed, retryAfterMs: allowed ? 0 : 30_000 }),
  };
}

function makeContext(
  diceRollService: DiceRollService,
  sessionService: SessionService,
  campaignMemberService: CampaignMemberService,
  currentUser: User | null,
  rateLimiter: RateLimiter = makeRateLimiter(),
): GraphQLContext {
  return {
    diceRollService,
    sessionService,
    campaignMemberService,
    rateLimiter,
    clientIp: "203.0.113.7",
    // requirePlayableCampaign resolves the campaign to check its kind; a
    // regular (non-scenario) campaign lets rolls through, which is what
    // these tests exercise.
    campaignService: {
      getCampaignById: vi.fn().mockResolvedValue({ IsScenario: false }),
    },
    currentUser,
    pubSub: { publish: vi.fn() },
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
  } as unknown as GraphQLContext;
}

const authenticatedUser = User.create({
  email: "user@example.com",
  password: "hashed-password-placeholder",
});

function makeMembership(role: CampaignMember["Role"]) {
  return CampaignMember.create({
    campaignId: "campaign-1",
    userId: authenticatedUser.Id,
    role,
  });
}

function makeSessionWithStatus(status: SessionStatus): Session {
  const session = Session.create({
    campaignId: "campaign-1",
    sessionNumber: 1,
    date: new Date("2024-01-01T00:00:00Z"),
  });

  if (status === SessionStatus.IN_PROGRESS) {
    session.start();
  } else if (status === SessionStatus.PAUSED) {
    session.start();
    session.pause();
  } else if (status === SessionStatus.FINALIZED) {
    session.finalize();
  }

  return session;
}

const baseInput = {
  campaignId: "campaign-1",
  groups: [{ sides: 10, count: 1 }],
};

describe("diceRolls Mutation.rollDice", () => {
  it.each([SessionStatus.NEW, SessionStatus.PAUSED, SessionStatus.FINALIZED])(
    "rejects rolling into a %s session",
    async (status) => {
      const diceRollService = makeDiceRollService();
      const sessionService = makeSessionService();
      const campaignMemberService = makeCampaignMemberService();
      const session = makeSessionWithStatus(status);
      vi.mocked(sessionService.getSession).mockResolvedValue(session);
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        makeMembership("PLAYER"),
      );
      const context = makeContext(
        diceRollService,
        sessionService,
        campaignMemberService,
        authenticatedUser,
      );

      await expect(
        Mutation.rollDice(
          undefined,
          { input: { ...baseInput, sessionId: session.Id.toString() } },
          context,
        ),
      ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
      expect(diceRollService.rollDice).not.toHaveBeenCalled();
    },
  );

  it("rejects a non-attendee PLAYER rolling into a PRIVATE session", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    const session = makeSessionWithStatus(SessionStatus.IN_PROGRESS);
    session.changeVisibility(SessionVisibility.PRIVATE);
    vi.mocked(sessionService.getSession).mockResolvedValue(session);
    vi.mocked(sessionService.listAttendeeUserIds).mockResolvedValue([]);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      makeMembership("PLAYER"),
    );
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    await expect(
      Mutation.rollDice(
        undefined,
        { input: { ...baseInput, sessionId: session.Id.toString() } },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
    expect(diceRollService.rollDice).not.toHaveBeenCalled();
  });

  it("allows an attendee to roll into a PRIVATE IN_PROGRESS session", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    const session = makeSessionWithStatus(SessionStatus.IN_PROGRESS);
    session.changeVisibility(SessionVisibility.PRIVATE);
    vi.mocked(sessionService.getSession).mockResolvedValue(session);
    vi.mocked(sessionService.listAttendeeUserIds).mockResolvedValue([
      authenticatedUser.Id.toString(),
    ]);
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      makeMembership("PLAYER"),
    );
    const diceRoll = DiceRoll.roll({
      campaignId: "campaign-1",
      sessionId: session.Id.toString(),
      rollerUserId: authenticatedUser.Id.toString(),
      groups: [{ sides: 10, count: 1 }],
    });
    vi.mocked(diceRollService.rollDice).mockResolvedValue(diceRoll);
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.rollDice(
      undefined,
      { input: { ...baseInput, sessionId: session.Id.toString() } },
      context,
    );

    expect(result).toBe(diceRoll);
    expect(context.pubSub.publish).toHaveBeenCalledWith(
      "campaignDiceRolled",
      diceRoll.CampaignId,
      { diceRoll },
    );
  });

  it("allows a session-less roll regardless of any session state", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      makeMembership("PLAYER"),
    );
    const diceRoll = DiceRoll.roll({
      campaignId: "campaign-1",
      sessionId: null,
      rollerUserId: authenticatedUser.Id.toString(),
      groups: [{ sides: 10, count: 1 }],
    });
    vi.mocked(diceRollService.rollDice).mockResolvedValue(diceRoll);
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );

    const result = await Mutation.rollDice(
      undefined,
      { input: baseInput },
      context,
    );

    expect(sessionService.getSession).not.toHaveBeenCalled();
    expect(result).toBe(diceRoll);
    expect(context.pubSub.publish).toHaveBeenCalledWith(
      "campaignDiceRolled",
      diceRoll.CampaignId,
      { diceRoll },
    );
  });

  // rollDice is the only pub/sub publisher a PLAYER can drive at will, and it
  // had no bucket at all: one call wakes an execution on every open
  // campaignDiceRolled stream, so an unthrottled loop here is an amplifier
  // against however many streams the caller has opened (see
  // MAX_SUBSCRIPTION_EVENT_UNITS, which caps the other factor).
  describe("rate limiting", () => {
    it("consumes a user- and IP-keyed bucket before rolling", async () => {
      const diceRollService = makeDiceRollService();
      const sessionService = makeSessionService();
      const campaignMemberService = makeCampaignMemberService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        makeMembership("PLAYER"),
      );
      vi.mocked(diceRollService.rollDice).mockResolvedValue(
        DiceRoll.roll({
          campaignId: "campaign-1",
          sessionId: null,
          rollerUserId: authenticatedUser.Id.toString(),
          groups: [{ sides: 10, count: 1 }],
        }),
      );
      const rateLimiter = makeRateLimiter();
      const context = makeContext(
        diceRollService,
        sessionService,
        campaignMemberService,
        authenticatedUser,
        rateLimiter,
      );

      await Mutation.rollDice(undefined, { input: baseInput }, context);

      expect(rateLimiter.consume).toHaveBeenCalledWith(
        `rollDice:user:${authenticatedUser.Id.toString()}`,
        DICE_ROLL_RATE_LIMIT,
        DICE_ROLL_RATE_WINDOW_MS,
      );
      expect(rateLimiter.consume).toHaveBeenCalledWith(
        "rollDice:ip:203.0.113.7",
        DICE_ROLL_RATE_LIMIT,
        DICE_ROLL_RATE_WINDOW_MS,
      );
    });

    it("refuses the roll — and the publish it would fan out — once the bucket is spent", async () => {
      const diceRollService = makeDiceRollService();
      const sessionService = makeSessionService();
      const campaignMemberService = makeCampaignMemberService();
      vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
        makeMembership("PLAYER"),
      );
      const context = makeContext(
        diceRollService,
        sessionService,
        campaignMemberService,
        authenticatedUser,
        makeRateLimiter(false),
      );

      await expect(
        Mutation.rollDice(undefined, { input: baseInput }, context),
      ).rejects.toMatchObject({ extensions: { code: "TOO_MANY_REQUESTS" } });

      expect(diceRollService.rollDice).not.toHaveBeenCalled();
      expect(context.pubSub.publish).not.toHaveBeenCalled();
    });
  });

  it("rejects rolling in a scenario workspace", async () => {
    const diceRollService = makeDiceRollService();
    const sessionService = makeSessionService();
    const campaignMemberService = makeCampaignMemberService();
    vi.mocked(campaignMemberService.getMembership).mockResolvedValue(
      makeMembership("OWNER"),
    );
    const context = makeContext(
      diceRollService,
      sessionService,
      campaignMemberService,
      authenticatedUser,
    );
    vi.mocked(context.campaignService.getCampaignById).mockResolvedValue({
      IsScenario: true,
    } as never);

    await expect(
      Mutation.rollDice(undefined, { input: baseInput }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(diceRollService.rollDice).not.toHaveBeenCalled();
  });
});
