import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPubSub } from "graphql-yoga";
import {
  Campaign,
  CampaignMember,
  CampaignRole,
  CampaignTimer,
  User,
} from "@campaignos/domain";
import { Mutation } from "./Mutation";
import type { GraphQLContext } from "../../../../graphql/context";
import type { PubSubChannels } from "../../../../graphql/pubsub";
import { RequestCache } from "../../../../graphql/requestCache";
import type { CampaignTimerService } from "../../application/CampaignTimerService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { CampaignService } from "../../../campaigns/application/CampaignService";
import type { EntityService } from "../../../entities/application/EntityService";

const authenticatedUser = User.create({
  email: "storyteller@example.com",
  password: "hashed-password-placeholder",
});

function makeTimer(visibleToPlayers = true): CampaignTimer {
  return CampaignTimer.create({
    campaignId: "campaign-1",
    label: "Ritual",
    mode: "COUNTDOWN",
    durationSeconds: 60,
    visibleToPlayers,
  });
}

function makeTimerService(timer: CampaignTimer): CampaignTimerService {
  const change = {
    timer,
    wasVisibleToPlayers: timer.VisibleToPlayers,
  };
  return {
    getTimer: vi.fn().mockResolvedValue(timer),
    listTimers: vi.fn(),
    findRoundTimer: vi.fn(),
    createTimer: vi.fn().mockResolvedValue(timer),
    updateTimer: vi.fn().mockResolvedValue(change),
    deleteTimer: vi.fn().mockResolvedValue(timer),
    startTimer: vi.fn().mockResolvedValue(change),
    pauseTimer: vi.fn().mockResolvedValue(change),
    resetTimer: vi.fn().mockResolvedValue(change),
    advanceRound: vi.fn().mockResolvedValue(change),
  } as unknown as CampaignTimerService;
}

function makeContext(
  campaignTimerService: CampaignTimerService,
  role: CampaignRole | null,
  {
    currentUser = authenticatedUser as User | null,
    isScenario = false,
    pubSub = createPubSub<PubSubChannels>(),
  } = {},
): GraphQLContext {
  const campaignMemberService = {
    getMembership: vi.fn().mockResolvedValue(
      role === null
        ? null
        : CampaignMember.create({
            campaignId: "campaign-1",
            userId: authenticatedUser.Id,
            role,
          }),
    ),
  } as unknown as CampaignMemberService;

  const campaignService = {
    getCampaignById: vi.fn().mockResolvedValue(
      Campaign.create({
        name: "Test campaign",
        kind: isScenario ? "SCENARIO" : "CAMPAIGN",
      }),
    ),
  } as unknown as CampaignService;

  return {
    campaignTimerService,
    campaignMemberService,
    campaignService,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
    currentUser,
    pubSub,
  } as GraphQLContext;
}

let timer: CampaignTimer;
let service: CampaignTimerService;

beforeEach(() => {
  timer = makeTimer();
  service = makeTimerService(timer);
});

describe("MANAGE_TIMERS gating", () => {
  it.each(["PLAYER", "OBSERVER"] as const)(
    "rejects %s starting a timer",
    async (role) => {
      const context = makeContext(service, role);

      await expect(
        Mutation.startCampaignTimer({}, { id: timer.Id.toString() }, context),
      ).rejects.toThrow("Your role does not allow you to perform this action.");
      expect(service.startTimer).not.toHaveBeenCalled();
    },
  );

  it.each(["OWNER", "STORYTELLER", "CO_STORYTELLER"] as const)(
    "allows %s to start a timer",
    async (role) => {
      const context = makeContext(service, role);

      await Mutation.startCampaignTimer(
        {},
        { id: timer.Id.toString() },
        context,
      );

      expect(service.startTimer).toHaveBeenCalledOnce();
    },
  );

  it("rejects a non-member of the timer's own campaign", async () => {
    const context = makeContext(service, null);

    await expect(
      Mutation.pauseCampaignTimer({}, { id: timer.Id.toString() }, context),
    ).rejects.toThrow("You are not a member of this campaign.");
  });

  it("guards on the timer's own campaign, not one the caller names", async () => {
    // The caller is an OWNER, but of a different campaign than the timer.
    const context = makeContext(service, "OWNER");
    const foreign = CampaignTimer.create({
      campaignId: "campaign-2",
      label: "Someone else's clock",
      mode: "STOPWATCH",
    });
    vi.mocked(service.getTimer).mockResolvedValue(foreign);
    const membership = vi.mocked(context.campaignMemberService.getMembership);
    membership.mockResolvedValue(null);

    await expect(
      Mutation.startCampaignTimer({}, { id: foreign.Id.toString() }, context),
    ).rejects.toThrow("You are not a member of this campaign.");
    expect(membership).toHaveBeenCalledWith("campaign-2", expect.any(String));
  });

  it("rejects creating a timer in a scenario workspace", async () => {
    const context = makeContext(service, "OWNER", { isScenario: true });

    await expect(
      Mutation.createCampaignTimer(
        {},
        {
          input: {
            campaignId: "campaign-1",
            label: "Ritual",
            mode: "COUNTDOWN",
            durationSeconds: 60,
          },
        },
        context,
      ),
    ).rejects.toThrow("This action isn't available in a scenario workspace.");
    expect(service.createTimer).not.toHaveBeenCalled();
  });
});

describe("publishing", () => {
  async function collectOne(
    pubSub: ReturnType<typeof createPubSub<PubSubChannels>>,
  ) {
    const iterator = pubSub.subscribe("campaignTimerChanged", "campaign-1");
    return (async () => {
      for await (const payload of iterator) {
        return payload;
      }
      return null;
    })();
  }

  it.each([
    ["startCampaignTimer", Mutation.startCampaignTimer],
    ["pauseCampaignTimer", Mutation.pauseCampaignTimer],
    ["resetCampaignTimer", Mutation.resetCampaignTimer],
  ] as const)("%s broadcasts the new state", async (_name, resolver) => {
    const pubSub = createPubSub<PubSubChannels>();
    const context = makeContext(service, "OWNER", { pubSub });
    const received = collectOne(pubSub);

    await resolver({}, { id: timer.Id.toString() }, context);

    // A mutation that changed the clock but didn't publish would leave every
    // other client at the table frozen on a stale reading — the one failure
    // this feature cannot tolerate.
    await expect(received).resolves.toMatchObject({
      campaignId: "campaign-1",
      timerId: timer.Id.toString(),
      timer,
    });
  });

  // A hide that queued behind a concurrent unhide: the copy the resolver
  // loaded first still says hidden, but players were just sent the unhidden
  // timer — so the publish must carry the before-state read under the lock,
  // or the subscription drops the event instead of telling them it is gone.
  it("publishes the before-state the change read under its lock", async () => {
    const pubSub = createPubSub<PubSubChannels>();
    const loadedHidden = makeTimer(false);
    const hiddenAgain = makeTimer(false);
    vi.mocked(service.getTimer).mockResolvedValue(loadedHidden);
    vi.mocked(service.updateTimer).mockResolvedValue({
      timer: hiddenAgain,
      wasVisibleToPlayers: true,
    });
    const context = makeContext(service, "OWNER", { pubSub });
    const received = collectOne(pubSub);

    await Mutation.updateCampaignTimer(
      {},
      { input: { id: loadedHidden.Id.toString(), visibleToPlayers: false } },
      context,
    );

    await expect(received).resolves.toMatchObject({
      timer: hiddenAgain,
      wasVisibleToPlayers: true,
    });
  });

  it("deleteCampaignTimer broadcasts a null timer", async () => {
    const pubSub = createPubSub<PubSubChannels>();
    const context = makeContext(service, "OWNER", { pubSub });
    const received = collectOne(pubSub);

    await Mutation.deleteCampaignTimer(
      {},
      { id: timer.Id.toString() },
      context,
    );

    await expect(received).resolves.toMatchObject({
      timerId: timer.Id.toString(),
      timer: null,
    });
  });
});

describe("advanceCampaignTimerRound", () => {
  it("forwards an explicit round so a combat system can mirror its own", async () => {
    const context = makeContext(service, "OWNER");

    await Mutation.advanceCampaignTimerRound(
      {},
      { id: timer.Id.toString(), round: 4 },
      context,
    );

    expect(service.advanceRound).toHaveBeenCalledWith(
      timer.Id.toString(),
      expect.any(Function),
      4,
      undefined,
    );
  });

  it("passes undefined when no round is given, so the domain increments", async () => {
    const context = makeContext(service, "OWNER");

    await Mutation.advanceCampaignTimerRound(
      {},
      { id: timer.Id.toString() },
      context,
    );

    expect(service.advanceRound).toHaveBeenCalledWith(
      timer.Id.toString(),
      expect.any(Function),
      undefined,
      undefined,
    );
  });

  // The compare half of the two-device race: a client names the run it saw
  // expire, and the service advances only if the clock is still on it.
  it("forwards the run the caller saw as a compare-and-swap", async () => {
    const context = makeContext(service, "OWNER");
    const seen = "2026-06-01T12:00:00.000Z";

    await Mutation.advanceCampaignTimerRound(
      {},
      { id: timer.Id.toString(), round: 2, expectedStartedAt: seen },
      context,
    );

    expect(service.advanceRound).toHaveBeenCalledWith(
      timer.Id.toString(),
      expect.any(Function),
      2,
      new Date(seen),
    );
  });
});
