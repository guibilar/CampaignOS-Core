import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  CampaignRole,
  Counter,
  User,
} from "@campaignos/domain";
import { Mutation } from "./Mutation";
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

describe("counters Mutation.createCounter", () => {
  const input = {
    campaignId: "campaign-1",
    name: "Doom of Harrow",
    stepCount: 6,
    steps: [{ index: 2, description: "Strange dreams begin" }],
  };

  it("rejects with UNAUTHENTICATED when logged out", async () => {
    const context = makeContext(counterService, null, null);

    await expect(
      Mutation.createCounter(undefined, { input }, context),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    expect(counterService.createCounter).not.toHaveBeenCalled();
  });

  it.each(["PLAYER", "OBSERVER"] satisfies CampaignRole[])(
    "rejects a %s",
    async (role) => {
      const context = makeContext(counterService, role);

      await expect(
        Mutation.createCounter(undefined, { input }, context),
      ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
      expect(counterService.createCounter).not.toHaveBeenCalled();
    },
  );

  it("passes the input through for a writer", async () => {
    const counter = makeCounter();
    vi.mocked(counterService.createCounter).mockResolvedValue(counter);
    const context = makeContext(counterService, "CO_STORYTELLER");

    const result = await Mutation.createCounter(undefined, { input }, context);

    expect(counterService.createCounter).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      name: "Doom of Harrow",
      description: undefined,
      stepCount: 6,
      steps: [{ index: 2, description: "Strange dreams begin" }],
    });
    expect(result).toBe(counter);
  });
});

describe("counters Mutation.updateCounter", () => {
  it("guards on the counter's own campaign, not the caller's claim", async () => {
    // The counter belongs to campaign-1; the caller has no membership there.
    vi.mocked(counterService.getCounter).mockResolvedValue(makeCounter());
    const context = makeContext(counterService, null);

    await expect(
      Mutation.updateCounter(
        undefined,
        { input: { id: "counter-1", name: "Renamed" } },
        context,
      ),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(counterService.updateCounter).not.toHaveBeenCalled();
  });

  it("normalizes absent optional fields to undefined", async () => {
    const counter = makeCounter();
    vi.mocked(counterService.getCounter).mockResolvedValue(counter);
    vi.mocked(counterService.updateCounter).mockResolvedValue(counter);
    const context = makeContext(counterService, "OWNER");

    await Mutation.updateCounter(
      undefined,
      { input: { id: "counter-1", stepCount: 8 } },
      context,
    );

    expect(counterService.updateCounter).toHaveBeenCalledWith({
      id: "counter-1",
      name: undefined,
      description: undefined,
      stepCount: 8,
      steps: undefined,
    });
  });
});

describe("counters Mutation progress", () => {
  it.each([
    ["advanceCounter", "advanceCounter"],
    ["regressCounter", "regressCounter"],
  ] as const)(
    "%s delegates to the service for a writer",
    async (mutation, serviceMethod) => {
      const counter = makeCounter();
      vi.mocked(counterService.getCounter).mockResolvedValue(counter);
      vi.mocked(counterService[serviceMethod]).mockResolvedValue(counter);
      const context = makeContext(counterService, "STORYTELLER");

      const result = await Mutation[mutation](
        undefined,
        { id: "counter-1" },
        context,
      );

      expect(counterService[serviceMethod]).toHaveBeenCalledWith("counter-1");
      expect(result).toBe(counter);
    },
  );

  it("setCounterProgress passes the explicit value through", async () => {
    const counter = makeCounter();
    vi.mocked(counterService.getCounter).mockResolvedValue(counter);
    vi.mocked(counterService.setProgress).mockResolvedValue(counter);
    const context = makeContext(counterService, "OWNER");

    await Mutation.setCounterProgress(
      undefined,
      { id: "counter-1", filled: 3 },
      context,
    );

    expect(counterService.setProgress).toHaveBeenCalledWith("counter-1", 3);
  });

  it("rejects a PLAYER ticking a revealed counter", async () => {
    vi.mocked(counterService.getCounter).mockResolvedValue(makeCounter(true));
    const context = makeContext(counterService, "PLAYER");

    await expect(
      Mutation.advanceCounter(undefined, { id: "counter-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(counterService.advanceCounter).not.toHaveBeenCalled();
  });
});

describe("counters Mutation.deleteCounter", () => {
  it("returns true for a writer", async () => {
    vi.mocked(counterService.getCounter).mockResolvedValue(makeCounter());
    const context = makeContext(counterService, "OWNER");

    await expect(
      Mutation.deleteCounter(undefined, { id: "counter-1" }, context),
    ).resolves.toBe(true);
    expect(counterService.deleteCounter).toHaveBeenCalledWith("counter-1");
  });

  it("rejects an OBSERVER on a revealed counter", async () => {
    vi.mocked(counterService.getCounter).mockResolvedValue(makeCounter(true));
    const context = makeContext(counterService, "OBSERVER");

    await expect(
      Mutation.deleteCounter(undefined, { id: "counter-1" }, context),
    ).rejects.toMatchObject({ extensions: { code: "FORBIDDEN" } });
    expect(counterService.deleteCounter).not.toHaveBeenCalled();
  });
});

// FORBIDDEN on a hidden counter but NOT_FOUND on a deleted one would let a
// Player probe which counter ids exist; a hidden counter must answer exactly
// as a missing one does, before the writer check is ever reached.
describe("counters Mutation existence oracle", () => {
  const calls = {
    updateCounter: (context: GraphQLContext) =>
      Mutation.updateCounter(
        undefined,
        { input: { id: "counter-1", name: "Renamed" } },
        context,
      ),
    deleteCounter: (context: GraphQLContext) =>
      Mutation.deleteCounter(undefined, { id: "counter-1" }, context),
    setCounterProgress: (context: GraphQLContext) =>
      Mutation.setCounterProgress(
        undefined,
        { id: "counter-1", filled: 2 },
        context,
      ),
    advanceCounter: (context: GraphQLContext) =>
      Mutation.advanceCounter(undefined, { id: "counter-1" }, context),
    regressCounter: (context: GraphQLContext) =>
      Mutation.regressCounter(undefined, { id: "counter-1" }, context),
  } as const;
  const mutations = Object.keys(calls) as (keyof typeof calls)[];
  const serviceMethod = {
    updateCounter: "updateCounter",
    deleteCounter: "deleteCounter",
    setCounterProgress: "setProgress",
    advanceCounter: "advanceCounter",
    regressCounter: "regressCounter",
  } as const;

  describe.each(["PLAYER", "OBSERVER"] as const)("for a %s", (role) => {
    it.each(mutations)(
      "%s answers NOT_FOUND for a hidden counter",
      async (mutation) => {
        vi.mocked(counterService.getCounter).mockResolvedValue(makeCounter());
        const context = makeContext(counterService, role);

        await expect(calls[mutation](context)).rejects.toMatchObject({
          extensions: { code: "NOT_FOUND" },
        });
        expect(counterService[serviceMethod[mutation]]).not.toHaveBeenCalled();
      },
    );

    it.each(mutations)(
      "%s answers FORBIDDEN for a revealed counter",
      async (mutation) => {
        vi.mocked(counterService.getCounter).mockResolvedValue(
          makeCounter(true),
        );
        const context = makeContext(counterService, role);

        await expect(calls[mutation](context)).rejects.toMatchObject({
          extensions: { code: "FORBIDDEN" },
        });
        expect(counterService[serviceMethod[mutation]]).not.toHaveBeenCalled();
      },
    );
  });

  it.each(mutations)(
    "%s still reaches the service for a writer on a hidden counter",
    async (mutation) => {
      const counter = makeCounter();
      vi.mocked(counterService.getCounter).mockResolvedValue(counter);
      vi.mocked(counterService[serviceMethod[mutation]]).mockResolvedValue(
        counter as never,
      );
      const context = makeContext(counterService, "CO_STORYTELLER");

      await calls[mutation](context);

      expect(counterService[serviceMethod[mutation]]).toHaveBeenCalled();
    },
  );
});
