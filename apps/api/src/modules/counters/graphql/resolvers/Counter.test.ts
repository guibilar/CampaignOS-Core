import { describe, expect, it, vi } from "vitest";
import {
  CampaignMember,
  CampaignRole,
  Counter as DomainCounter,
  User,
} from "@campaignos/domain";
import { Counter } from "./Counter";
import type { GraphQLContext } from "../../../../graphql/context";
import { RequestCache } from "../../../../graphql/requestCache";
import type { CampaignMemberService } from "../../../campaignMembers/application/CampaignMemberService";
import type { EntityService } from "../../../entities/application/EntityService";

const viewer = User.create({
  email: "viewer@example.com",
  password: "hashed-password-placeholder",
});

function makeContext(
  role: CampaignRole | null,
  currentUser: User | null = viewer,
): GraphQLContext {
  const campaignMemberService = {
    getMembership: vi.fn().mockResolvedValue(
      role === null
        ? null
        : CampaignMember.create({
            campaignId: "campaign-1",
            userId: viewer.Id,
            role,
          }),
    ),
  } as unknown as CampaignMemberService;

  return {
    campaignMemberService,
    requestCache: new RequestCache(
      {} as unknown as EntityService,
      campaignMemberService,
    ),
    currentUser,
  } as GraphQLContext;
}

/** A revealed clock, four of six lit, with prep written on two of its steps. */
function makeCounter(): DomainCounter {
  const counter = DomainCounter.create({
    campaignId: "campaign-1",
    name: "Doom of Harrow",
    description: "Fires when the cult finishes the rite.",
    stepCount: 6,
    visibleToPlayers: true,
    steps: [
      { index: 4, description: "The lights go out on Curwen Street." },
      { index: 6, description: "The gate opens." },
    ],
  });
  counter.setProgress(4);
  return counter;
}

const WRITER_ROLES: CampaignRole[] = ["OWNER", "STORYTELLER", "CO_STORYTELLER"];
const PLAYER_ROLES: CampaignRole[] = ["PLAYER", "OBSERVER"];

describe("Counter field redaction — the face of the clock", () => {
  // The half a reveal is *for*. If any of these ever start redacting, showing
  // a counter to the table stops meaning anything.
  it.each([...WRITER_ROLES, ...PLAYER_ROLES])("reaches a %s intact", (role) => {
    const counter = makeCounter();

    expect(Counter.name(counter)).toBe("Doom of Harrow");
    expect(Counter.stepCount(counter)).toBe(6);
    expect(Counter.filled(counter)).toBe(4);
    expect(Counter.isComplete(counter)).toBe(false);
    // The role is irrelevant to these — they are plain projections with no
    // context argument at all, which is the strongest statement that they
    // carry no per-viewer decision.
    expect(role).toBeTruthy();
  });

  it("keeps every segment in the list for a player, so the clock renders", async () => {
    const steps = await Counter.steps(
      makeCounter(),
      undefined,
      makeContext("PLAYER"),
    );

    expect(steps.map((step) => step.index)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe("Counter field redaction — the prep", () => {
  it.each(WRITER_ROLES)("reaches a %s in full", async (role) => {
    const counter = makeCounter();
    const context = makeContext(role);

    await expect(
      Counter.description(counter, undefined, context),
    ).resolves.toBe("Fires when the cult finishes the rite.");
    await expect(
      Counter.currentStepDescription(counter, undefined, context),
    ).resolves.toBe("The lights go out on Curwen Street.");
    await expect(
      Counter.steps(counter, undefined, context).then((steps) =>
        steps.map((step) => step.description),
      ),
    ).resolves.toEqual([
      null,
      null,
      null,
      "The lights go out on Curwen Street.",
      null,
      "The gate opens.",
    ]);
  });

  /**
   * The single mistake this feature can make. The counter is revealed, so the
   * player can see it fill — and the sixth step's text is the plot the clock
   * exists to build toward. Redacting it is the whole reason the reveal is
   * safe to offer at all.
   */
  it.each(PLAYER_ROLES)(
    "is withheld from a %s on a revealed counter",
    async (role) => {
      const counter = makeCounter();
      const context = makeContext(role);

      await expect(
        Counter.description(counter, undefined, context),
      ).resolves.toBeNull();
      await expect(
        Counter.currentStepDescription(counter, undefined, context),
      ).resolves.toBeNull();
      await expect(
        Counter.steps(counter, undefined, context).then((steps) =>
          steps.map((step) => step.description),
        ),
      ).resolves.toEqual([null, null, null, null, null, null]);
    },
  );

  // Null rather than an empty string, so a withheld consequence and a step
  // nobody wrote anything on look identical — the difference is itself a
  // signal about where the Storyteller's attention is.
  it("makes a withheld consequence indistinguishable from an empty one", async () => {
    const steps = await Counter.steps(
      makeCounter(),
      undefined,
      makeContext("PLAYER"),
    );

    expect(new Set(steps.map((step) => step.description))).toEqual(
      new Set([null]),
    );
  });

  // Fails closed, like Entity.extensionValues' sheet gate: a context with no
  // user or no membership (a stale subscription snapshot) reads as "prep is
  // not for you" rather than throwing, so one redacted field cannot break the
  // query around it.
  it.each([
    ["no authenticated user", makeContext("STORYTELLER", null)],
    ["no membership", makeContext(null)],
  ])("withholds prep when there is %s", async (_label, context) => {
    await expect(
      Counter.description(makeCounter(), undefined, context),
    ).resolves.toBeNull();
  });
});
