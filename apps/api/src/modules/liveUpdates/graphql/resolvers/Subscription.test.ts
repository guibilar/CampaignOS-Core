import { describe, expect, it, vi } from "vitest";
import { createPubSub } from "graphql-yoga";
import { CampaignMember, CampaignRole, User } from "@campaignos/domain";

import { Subscription } from "./Subscription";
import type { GraphQLContext } from "../../../../graphql/context";
import type {
  CampaignDataChangedPayload,
  ChangeAudience,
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
  audience: ChangeAudience,
  overrides: Partial<CampaignDataChangedPayload> = {},
): CampaignDataChangedPayload {
  return {
    campaignId: "campaign-1",
    resource: "ENTITY",
    action: "UPDATED",
    id: "entity-1",
    audience,
    actorUserId: "someone-else",
    ...overrides,
  };
}

describe("Subscription.campaignDataChanged subscribe", () => {
  it("rejects a non-member", async () => {
    await expect(
      Subscription.campaignDataChanged.subscribe(
        {},
        { campaignId: "campaign-1" },
        makeContext(null),
      ),
    ).rejects.toThrow("You are not a member of this campaign.");
  });

  it.each(["OWNER", "PLAYER", "OBSERVER"] as const)(
    "lets %s open a stream — knowing the campaign changed is not a privilege",
    async (role) => {
      await expect(
        Subscription.campaignDataChanged.subscribe(
          {},
          { campaignId: "campaign-1" },
          makeContext(role),
        ),
      ).resolves.toBeDefined();
    },
  );
});

describe("Subscription.campaignDataChanged resolve", () => {
  it("drops the event when the subscriber is no longer a member", async () => {
    await expect(
      Subscription.campaignDataChanged.resolve(
        payload({ kind: "EVERYONE" }),
        {},
        makeContext(null),
      ),
    ).resolves.toBeNull();
  });

  it("delivers a party-visible change with its id", async () => {
    await expect(
      Subscription.campaignDataChanged.resolve(
        payload({ kind: "EVERYONE" }),
        {},
        makeContext("PLAYER"),
      ),
    ).resolves.toEqual({
      resource: "ENTITY",
      action: "UPDATED",
      id: "entity-1",
      actorUserId: "someone-else",
    });
  });

  it("withholds the id of a hidden row from a Player, but not the event", async () => {
    // Both halves matter. The id is what a Player must not learn; the *event*
    // is what they must — a row going STORYTELLER is exactly the change that
    // has to make it disappear from their screen, and silence would freeze it
    // there instead.
    await expect(
      Subscription.campaignDataChanged.resolve(
        payload({ kind: "STORYTELLERS" }),
        {},
        makeContext("PLAYER"),
      ),
    ).resolves.toEqual({
      resource: "ENTITY",
      action: "UPDATED",
      id: null,
      // Withheld with the id: who just wrote a hidden row is a fact about it.
      actorUserId: null,
    });
  });

  it("keeps the actor on a withheld ping when the reader is the actor", async () => {
    // A Player's own PRIVATE note: they may not be told its id on this
    // channel, but recognising the echo of their own mutation is harmless.
    await expect(
      Subscription.campaignDataChanged.resolve(
        payload(
          { kind: "STORYTELLERS" },
          { actorUserId: member.Id.toString() },
        ),
        {},
        makeContext("PLAYER"),
      ),
    ).resolves.toMatchObject({ id: null, actorUserId: member.Id.toString() });
  });

  it("gives a Storyteller the id of a hidden row", async () => {
    await expect(
      Subscription.campaignDataChanged.resolve(
        payload({ kind: "STORYTELLERS" }),
        {},
        makeContext("STORYTELLER"),
      ),
    ).resolves.toMatchObject({ id: "entity-1" });
  });

  it("gives a targeted Player the id, and withholds it from the rest", async () => {
    const targeted = makeContext("PLAYER");
    const other = makeContext(
      "PLAYER",
      User.create({
        email: "other@example.com",
        password: "hashed-password-placeholder",
      }),
    );

    await expect(
      Subscription.campaignDataChanged.resolve(
        payload({
          kind: "TARGETED",
          recipientIds: [member.Id.toString()],
        }),
        {},
        targeted,
      ),
    ).resolves.toMatchObject({ id: "entity-1" });

    await expect(
      Subscription.campaignDataChanged.resolve(
        payload({
          kind: "TARGETED",
          recipientIds: [member.Id.toString()],
        }),
        {},
        other,
      ),
    ).resolves.toMatchObject({ id: null });
  });

  it("keeps a handout's id from a Storyteller it is not addressed to", async () => {
    const id = (recipientIds: string[], resource: "NOTE" | "RELATIONSHIP") =>
      Subscription.campaignDataChanged.resolve(
        payload({ kind: "TARGETED", recipientIds }, { resource }),
        {},
        makeContext("STORYTELLER"),
      );

    await expect(id(["someone"], "NOTE")).resolves.toMatchObject({ id: null });
    await expect(id([member.Id.toString()], "NOTE")).resolves.toMatchObject({
      id: "entity-1",
    });
    // Nobody left on it reads as PRIVATE, and a relationship has no such rule.
    await expect(id([], "NOTE")).resolves.toMatchObject({ id: "entity-1" });
    await expect(id(["someone"], "RELATIONSHIP")).resolves.toMatchObject({
      id: "entity-1",
    });
  });

  it("drops a resource the subscriber did not ask for", async () => {
    await expect(
      Subscription.campaignDataChanged.resolve(
        payload({ kind: "EVERYONE" }, { resource: "NOTE" }),
        { resources: ["COUNTER"] },
        makeContext("PLAYER"),
      ),
    ).resolves.toBeNull();
  });

  it("delivers everything when no resource filter is given", async () => {
    await expect(
      Subscription.campaignDataChanged.resolve(
        payload({ kind: "EVERYONE" }, { resource: "MAP" }),
        { resources: null },
        makeContext("PLAYER"),
      ),
    ).resolves.toMatchObject({ resource: "MAP" });
  });
});
