import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  CampaignRole,
  Counter,
  User,
} from "@campaignos/domain";
import { Query } from "./Query";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { CounterService } from "../../application/CounterService";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

function makeCounterService(): CounterService {
  return {
    listCounters: vi.fn(),
    getCounter: vi.fn(),
    createCounter: vi.fn(),
    updateCounter: vi.fn(),
    deleteCounter: vi.fn(),
    setProgress: vi.fn(),
    advanceCounter: vi.fn(),
    regressCounter: vi.fn(),
  } as unknown as CounterService;
}

const authenticatedUser = User.create({
  email: "storyteller@example.com",
  password: "hashed-password-placeholder",
});

function makeContext(
  counterService: CounterService,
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
    counterService,
    campaignMemberService,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
    currentUser,
  } as GraphQLContext;
}

function makeCounter(visibleToPlayers = false): Counter {
  return Counter.create({
    campaignId: "campaign-1",
    name: "Doom of Harrow",
    stepCount: 6,
    visibleToPlayers,
  });
}

let counterService: CounterService;

beforeEach(() => {
  counterService = makeCounterService();
});

describe("counters Query.counters", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const context = makeContext(counterService, null, null);

    await expect(
      Query.counters(undefined, { campaignId: "campaign-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    expect(counterService.listCounters).not.toHaveBeenCalled();
  });

  it("rejects with FORBIDDEN when not a member", async () => {
    const context = makeContext(counterService, null);

    await expect(
      Query.counters(undefined, { campaignId: "campaign-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(counterService.listCounters).not.toHaveBeenCalled();
  });

  // Reads are member-gated and filtered now (KAN-278), where they used to be
  // refused outright below the writer tier.
  it.each(["PLAYER", "OBSERVER"] satisfies CampaignRole[])(
    "hides an unrevealed counter from a %s",
    async (role) => {
      vi.mocked(counterService.listCounters).mockResolvedValue([makeCounter()]);
      const context = makeContext(counterService, role);

      await expect(
        Query.counters(undefined, { campaignId: "campaign-1" }, context),
      ).resolves.toEqual([]);
    },
  );

  it.each(["PLAYER", "OBSERVER"] satisfies CampaignRole[])(
    "returns a revealed counter to a %s",
    async (role) => {
      const revealed = makeCounter(true);
      vi.mocked(counterService.listCounters).mockResolvedValue([
        makeCounter(),
        revealed,
      ]);
      const context = makeContext(counterService, role);

      await expect(
        Query.counters(undefined, { campaignId: "campaign-1" }, context),
      ).resolves.toEqual([revealed]);
    },
  );

  it.each(["OWNER", "STORYTELLER", "CO_STORYTELLER"] satisfies CampaignRole[])(
    "returns every counter, revealed or not, to a %s",
    async (role) => {
      const counters = [makeCounter(), makeCounter(true)];
      vi.mocked(counterService.listCounters).mockResolvedValue(counters);
      const context = makeContext(counterService, role);

      const result = await Query.counters(
        undefined,
        { campaignId: "campaign-1" },
        context,
      );

      expect(counterService.listCounters).toHaveBeenCalledWith("campaign-1", {
        visibleToPlayersOnly: false,
      });
      expect(result).toEqual(counters);
    },
  );

  // The repository caps the list, so filtering only after it let enough
  // hidden counters push every revealed one off a Player's list.
  it.each(["PLAYER", "OBSERVER"] satisfies CampaignRole[])(
    "asks the query itself for revealed counters only, for a %s",
    async (role) => {
      vi.mocked(counterService.listCounters).mockResolvedValue([]);
      const context = makeContext(counterService, role);

      await Query.counters(undefined, { campaignId: "campaign-1" }, context);

      expect(counterService.listCounters).toHaveBeenCalledWith("campaign-1", {
        visibleToPlayersOnly: true,
      });
    },
  );
});

describe("counters Query.counter", () => {
  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const context = makeContext(counterService, null, null);

    await expect(
      Query.counter(undefined, { id: "counter-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    expect(counterService.getCounter).not.toHaveBeenCalled();
  });

  /**
   * NOT_FOUND rather than FORBIDDEN, and the distinction is the point:
   * "forbidden" would confirm a counter with that id exists in a campaign this
   * player belongs to, which is exactly what a hidden doom clock must not
   * announce. Guessing ids gets the same answer as asking for one that never
   * existed.
   */
  it("reports an unrevealed counter as missing to a PLAYER", async () => {
    vi.mocked(counterService.getCounter).mockResolvedValue(makeCounter());
    const context = makeContext(counterService, "PLAYER");

    await expect(
      Query.counter(undefined, { id: "counter-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });

  it("returns a revealed counter to a PLAYER", async () => {
    const counter = makeCounter(true);
    vi.mocked(counterService.getCounter).mockResolvedValue(counter);
    const context = makeContext(counterService, "PLAYER");

    await expect(
      Query.counter(undefined, { id: "counter-1" }, context),
    ).resolves.toBe(counter);
  });

  it("rejects a non-member with FORBIDDEN", async () => {
    vi.mocked(counterService.getCounter).mockResolvedValue(makeCounter(true));
    const context = makeContext(counterService, null);

    await expect(
      Query.counter(undefined, { id: "counter-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
  });

  it("returns the counter for a writer", async () => {
    const counter = makeCounter();
    vi.mocked(counterService.getCounter).mockResolvedValue(counter);
    const context = makeContext(counterService, "STORYTELLER");

    const result = await Query.counter(undefined, { id: "counter-1" }, context);

    expect(counterService.getCounter).toHaveBeenCalledWith("counter-1");
    expect(result).toBe(counter);
  });
});
