import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  CampaignRole,
  CampaignTimer,
  User,
} from "@campaignos/domain";
import { Query } from "./Query";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { CampaignTimerService } from "../../application/CampaignTimerService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

const authenticatedUser = User.create({
  email: "member@example.com",
  password: "hashed-password-placeholder",
});

function makeTimerService(timers: CampaignTimer[]): CampaignTimerService {
  return {
    listTimers: vi.fn().mockResolvedValue(timers),
  } as unknown as CampaignTimerService;
}

function makeContext(
  campaignTimerService: CampaignTimerService,
  role: CampaignRole | null,
  currentUser: User | null = authenticatedUser,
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

  return {
    campaignTimerService,
    campaignMemberService,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
    currentUser,
  } as GraphQLContext;
}

function timer(label: string, visibleToPlayers: boolean): CampaignTimer {
  return CampaignTimer.create({
    campaignId: "campaign-1",
    label,
    mode: "COUNTDOWN",
    durationSeconds: 60,
    visibleToPlayers,
  });
}

let visible: CampaignTimer;
let hidden: CampaignTimer;
let service: CampaignTimerService;

beforeEach(() => {
  visible = timer("Break", true);
  hidden = timer("The cult arrives", false);
  service = makeTimerService([visible, hidden]);
});

describe("Query.campaignTimers", () => {
  it("rejects a non-member", async () => {
    const context = makeContext(service, null);

    await expect(
      Query.campaignTimers({}, { campaignId: "campaign-1" }, context),
    ).rejects.toThrow("You are not a member of this campaign.");
  });

  it("rejects when logged out", async () => {
    const context = makeContext(service, "OWNER", null);

    await expect(
      Query.campaignTimers({}, { campaignId: "campaign-1" }, context),
    ).rejects.toThrow();
  });

  it.each(["OWNER", "STORYTELLER", "CO_STORYTELLER"] as const)(
    "returns hidden timers to %s",
    async (role) => {
      const context = makeContext(service, role);

      const result = await Query.campaignTimers(
        {},
        { campaignId: "campaign-1" },
        context,
      );

      expect(result).toEqual([visible, hidden]);
    },
  );

  it.each(["PLAYER", "OBSERVER"] as const)(
    "hides non-player-visible timers from %s",
    async (role) => {
      const context = makeContext(service, role);

      const result = await Query.campaignTimers(
        {},
        { campaignId: "campaign-1" },
        context,
      );

      // The whole point of visibleToPlayers: a countdown to something the
      // players aren't meant to know about must not leak through a read that
      // any member is allowed to make.
      expect(result).toEqual([visible]);
    },
  );
});
