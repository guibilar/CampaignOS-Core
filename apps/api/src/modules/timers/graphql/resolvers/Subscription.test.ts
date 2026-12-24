import { describe, expect, it, vi } from "vitest";
import { createPubSub } from "graphql-yoga";
import {
  CampaignMember,
  CampaignRole,
  CampaignTimer,
  User,
} from "@campaignos/domain";
import { Subscription } from "./Subscription";
import type { GraphQLContext } from "../../../../graphql/context";
import type {
  CampaignTimerChangedPayload,
  PubSubChannels,
} from "../../../../graphql/pubsub";
import { RequestCache } from "../../../../graphql/requestCache";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

const member = User.create({
  email: "player@example.com",
  password: "hashed-password-placeholder",
});

function makeContext(
  role: CampaignRole | null,
  currentUser: User | null = member,
  pubSub = createPubSub<PubSubChannels>(),
): GraphQLContext {
  const membership =
    role === null || currentUser === null
      ? null
      : CampaignMember.create({
          campaignId: "campaign-1",
          userId: currentUser.Id,
          role,
        });

  const campaignMemberService = {
    getMembership: vi.fn().mockResolvedValue(membership),
  } as unknown as CampaignMemberService;

  return {
    campaignMemberService,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
    currentUser,
    // The resolver re-derives the session per event rather than trusting the
    // connect-time snapshot, so the context must carry what that check reads.
    currentUserId: currentUser?.Id.toString() ?? null,
    tokenClaims: currentUser
      ? {
          sub: currentUser.Id.toString(),
          issuedAt: Math.floor(Date.now() / 1000),
        }
      : null,
    userRepository: { findById: vi.fn().mockResolvedValue(currentUser) },
    pubSub,
    subscriptionCleanups: new Set<() => void>(),
  } as GraphQLContext;
}

function payload(
  visibleToPlayers: boolean,
  wasVisibleToPlayers = visibleToPlayers,
): CampaignTimerChangedPayload {
  const timer = CampaignTimer.create({
    campaignId: "campaign-1",
    label: "The cult arrives",
    mode: "COUNTDOWN",
    durationSeconds: 300,
    visibleToPlayers,
  });

  return {
    campaignId: "campaign-1",
    timerId: timer.Id.toString(),
    timer,
    wasVisibleToPlayers,
  };
}

describe("Subscription.campaignTimerChanged subscribe", () => {
  it("rejects a non-member", async () => {
    const context = makeContext(null);

    await expect(
      Subscription.campaignTimerChanged.subscribe(
        {},
        { campaignId: "campaign-1" },
        context,
      ),
    ).rejects.toThrow("You are not a member of this campaign.");
  });

  it.each(["OWNER", "PLAYER", "OBSERVER"] as const)(
    "lets %s open a stream — write access gates the mutations, not the stream",
    async (role) => {
      const context = makeContext(role);

      await expect(
        Subscription.campaignTimerChanged.subscribe(
          {},
          { campaignId: "campaign-1" },
          context,
        ),
      ).resolves.toBeDefined();
    },
  );
});

describe("Subscription.campaignTimerChanged resolve", () => {
  it("drops the event when the subscriber is no longer a member", async () => {
    const context = makeContext(null);

    await expect(
      Subscription.campaignTimerChanged.resolve(payload(true), {}, context),
    ).resolves.toBeNull();
  });

  it("drops the event when the session was revoked mid-stream", async () => {
    const context = makeContext("PLAYER");
    vi.mocked(context.userRepository.findById).mockResolvedValue(null);

    await expect(
      Subscription.campaignTimerChanged.resolve(payload(true), {}, context),
    ).resolves.toBeNull();
  });

  it("delivers a player-visible timer to a player", async () => {
    const context = makeContext("PLAYER");
    const event = payload(true);

    await expect(
      Subscription.campaignTimerChanged.resolve(event, {}, context),
    ).resolves.toMatchObject({ kind: "UPDATED", timer: event.timer });
  });

  it("delivers a hidden timer to the Storyteller tier", async () => {
    const context = makeContext("CO_STORYTELLER");
    const event = payload(false);

    await expect(
      Subscription.campaignTimerChanged.resolve(event, {}, context),
    ).resolves.toMatchObject({ kind: "UPDATED", timer: event.timer });
  });

  it.each(["PLAYER", "OBSERVER"] as const)(
    "turns a timer just hidden into a DELETED event for %s, not silence",
    async (role) => {
      const context = makeContext(role);
      const event = payload(false, true);

      // Dropping it instead would freeze the timer on that player's screen
      // forever the moment a Storyteller hides one mid-run — still counting,
      // and now permanently wrong.
      await expect(
        Subscription.campaignTimerChanged.resolve(event, {}, context),
      ).resolves.toEqual({
        kind: "DELETED",
        timerId: event.timerId,
        timer: null,
      });
    },
  );

  it.each(["PLAYER", "OBSERVER"] as const)(
    "says nothing to %s about a timer that stays hidden",
    async (role) => {
      const context = makeContext(role);

      // Every start/pause/advance of a hidden countdown used to reach players
      // as a DELETED event carrying its id — a log of when it was used.
      await expect(
        Subscription.campaignTimerChanged.resolve(payload(false), {}, context),
      ).resolves.toBeNull();
    },
  );

  it("passes a deletion through to everyone who could see the timer", async () => {
    const context = makeContext("PLAYER");

    await expect(
      Subscription.campaignTimerChanged.resolve(
        {
          campaignId: "campaign-1",
          timerId: "timer-1",
          timer: null,
          wasVisibleToPlayers: true,
        },
        {},
        context,
      ),
    ).resolves.toEqual({
      kind: "DELETED",
      timerId: "timer-1",
      timer: null,
    });
  });

  it("does not announce a hidden timer's deletion to a player", async () => {
    const event = {
      campaignId: "campaign-1",
      timerId: "timer-1",
      timer: null,
      wasVisibleToPlayers: false,
    };

    await expect(
      Subscription.campaignTimerChanged.resolve(
        event,
        {},
        makeContext("PLAYER"),
      ),
    ).resolves.toBeNull();
    await expect(
      Subscription.campaignTimerChanged.resolve(
        event,
        {},
        makeContext("STORYTELLER"),
      ),
    ).resolves.toMatchObject({ kind: "DELETED" });
  });
});
