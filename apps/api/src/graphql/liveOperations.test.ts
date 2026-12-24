import { parse } from "graphql";
import { describe, expect, it, vi } from "vitest";

import {
  ACCESS_REVOKED_SCOPE,
  CAMPAIGN_ACCESS_ENDED_CODE,
  campaignAccessEndedResult,
  listenForRevocations,
  LiveOperationRegistry,
  operationCampaignIds,
  publishCampaignArchived,
  publishMembershipEnded,
  publishSessionsRevoked,
  type LiveOperation,
} from "./liveOperations";
import type { AccessRevokedPayload } from "./pubsub";
import { schema } from "./schema";

function op(overrides: Partial<LiveOperation> = {}): LiveOperation {
  return {
    userId: "u1",
    campaignIds: ["c1"],
    connection: {},
    credentialValid: vi.fn(async () => true),
    isMember: vi.fn(async () => true),
    closeForRevokedSession: vi.fn(),
    end: vi.fn(),
    ...overrides,
  };
}

describe("LiveOperationRegistry", () => {
  it("indexes by user and campaign, and forgets an operation once removed", async () => {
    const registry = new LiveOperationRegistry();
    const a = op();
    const remove = registry.add(a);
    expect(registry.size()).toBe(1);

    remove();
    remove();
    expect(registry.size()).toBe(0);

    expect(
      await registry.handle({
        kind: "CAMPAIGN",
        campaignId: "c1",
        reason: "ARCHIVED",
      }),
    ).toBe(0);
    expect(a.end).not.toHaveBeenCalled();
  });

  describe("SESSION", () => {
    it("closes only the sockets whose credential is gone, checking each socket once", async () => {
      const registry = new LiveOperationRegistry();
      const deadSocket = {};
      const liveSocket = {};
      const credentialValid = vi.fn(async () => false);
      const dead1 = op({ connection: deadSocket, credentialValid });
      const dead2 = op({ connection: deadSocket, credentialValid });
      const live = op({
        connection: liveSocket,
        credentialValid: vi.fn(async () => true),
      });
      const someoneElse = op({ userId: "u2", connection: {} });
      [dead1, dead2, live, someoneElse].forEach((o) => registry.add(o));

      expect(await registry.handle({ kind: "SESSION", userId: "u1" })).toBe(1);

      expect(credentialValid).toHaveBeenCalledTimes(1);
      expect(dead1.closeForRevokedSession).toHaveBeenCalledTimes(1);
      expect(dead2.closeForRevokedSession).not.toHaveBeenCalled();
      expect(live.closeForRevokedSession).not.toHaveBeenCalled();
      expect(someoneElse.credentialValid).not.toHaveBeenCalled();
    });

    it("leaves a socket alone when its check fails rather than guessing", async () => {
      const registry = new LiveOperationRegistry();
      const flaky = op({
        credentialValid: vi.fn(async () => {
          throw new Error("db down");
        }),
      });
      registry.add(flaky);
      const error = vi.spyOn(console, "error").mockImplementation(() => {});

      expect(await registry.handle({ kind: "SESSION", userId: "u1" })).toBe(0);
      expect(flaky.closeForRevokedSession).not.toHaveBeenCalled();
      error.mockRestore();
    });

    it("costs nothing for a user with no open sockets", async () => {
      const registry = new LiveOperationRegistry();
      const other = op({ userId: "u2" });
      registry.add(other);
      expect(await registry.handle({ kind: "SESSION", userId: "u1" })).toBe(0);
      expect(other.credentialValid).not.toHaveBeenCalled();
    });
  });

  describe("MEMBERSHIP", () => {
    it("ends that user's operations on that campaign, and nothing else", async () => {
      const registry = new LiveOperationRegistry();
      const isMember = vi.fn(async () => false);
      const chat = op({ isMember });
      const pings = op({ isMember });
      const otherCampaign = op({ campaignIds: ["c2"], isMember });
      const otherUser = op({ userId: "u2" });
      [chat, pings, otherCampaign, otherUser].forEach((o) => registry.add(o));

      expect(
        await registry.handle({
          kind: "MEMBERSHIP",
          userId: "u1",
          campaignId: "c1",
          reason: "REMOVED",
        }),
      ).toBe(2);

      expect(isMember).toHaveBeenCalledTimes(1);
      expect(isMember).toHaveBeenCalledWith("c1");
      expect(chat.end).toHaveBeenCalledWith("c1", "REMOVED");
      expect(pings.end).toHaveBeenCalledWith("c1", "REMOVED");
      expect(otherCampaign.end).not.toHaveBeenCalled();
      expect(otherUser.end).not.toHaveBeenCalled();
    });

    it("does nothing when the user is a member again by the time it is checked", async () => {
      const registry = new LiveOperationRegistry();
      const back = op({ isMember: vi.fn(async () => true) });
      registry.add(back);
      expect(
        await registry.handle({
          kind: "MEMBERSHIP",
          userId: "u1",
          campaignId: "c1",
          reason: "REMOVED",
        }),
      ).toBe(0);
      expect(back.end).not.toHaveBeenCalled();
    });
  });

  describe("CAMPAIGN", () => {
    it("ends every operation on the archived campaign, whoever holds it", async () => {
      const registry = new LiveOperationRegistry();
      const owner = op({ userId: "owner" });
      const player = op({ userId: "p1" });
      const elsewhere = op({ userId: "p1", campaignIds: ["c2"] });
      [owner, player, elsewhere].forEach((o) => registry.add(o));

      expect(
        await registry.handle({
          kind: "CAMPAIGN",
          campaignId: "c1",
          reason: "ARCHIVED",
        }),
      ).toBe(2);
      expect(owner.end).toHaveBeenCalledWith("c1", "ARCHIVED");
      expect(player.end).toHaveBeenCalledWith("c1", "ARCHIVED");
      expect(elsewhere.end).not.toHaveBeenCalled();
    });
  });
});

describe("campaignAccessEndedResult", () => {
  it("carries a code, the reason and the campaign the client can act on", () => {
    const { errors } = campaignAccessEndedResult("c1", "REMOVED");
    expect(errors[0]!.toJSON()).toMatchObject({
      extensions: {
        code: CAMPAIGN_ACCESS_ENDED_CODE,
        reason: "REMOVED",
        campaignId: "c1",
      },
    });
    expect(
      campaignAccessEndedResult("c1", "ARCHIVED").errors[0]!.message,
    ).toMatch(/archived/i);
  });
});

describe("operationCampaignIds", () => {
  it("reads root fields reached through named and inline fragments", () => {
    expect(
      operationCampaignIds(
        parse(`
          subscription { ...F ... on Subscription { soundscapeChanged(campaignId: "y") { campaignId } } }
          fragment F on Subscription { campaignDataChanged(campaignId: "x") { resource } }
        `),
        undefined,
        undefined,
      ).sort(),
    ).toEqual(["x", "y"]);
  });

  it("reads a variable", () => {
    expect(
      operationCampaignIds(
        parse(
          `subscription($c: ID!) { campaignChatMessage(campaignId: $c) { id } }`,
        ),
        undefined,
        { c: "camp-1" },
      ),
    ).toEqual(["camp-1"]);
  });

  it("falls back to a variable's declared default, which execution applies", () => {
    const doc = parse(
      `subscription S($c: ID! = "camp-1") { campaignDataChanged(campaignId: $c) { resource } }`,
    );
    expect(operationCampaignIds(doc, undefined, {})).toEqual(["camp-1"]);
    expect(operationCampaignIds(doc, undefined, undefined)).toEqual(["camp-1"]);
    // A supplied value still wins over the default.
    expect(operationCampaignIds(doc, undefined, { c: "camp-2" })).toEqual([
      "camp-2",
    ]);
  });

  it("reads a literal, and every root field of the named operation", () => {
    expect(
      operationCampaignIds(
        parse(`
          subscription Other { soundscapeChanged(campaignId: "x") { campaignId } }
          subscription Two {
            a: campaignChatMessage(campaignId: "c1") { id }
            b: campaignDataChanged(campaignId: "c2") { id }
          }`),
        "Two",
        {},
      ),
    ).toEqual(["c1", "c2"]);
  });

  it("is empty when nothing names a campaign", () => {
    expect(
      operationCampaignIds(parse(`query { me { id } }`), null, null),
    ).toEqual([]);
  });

  it("covers every subscription in the schema: each one takes a campaignId", () => {
    const fields = schema.getSubscriptionType()!.getFields();
    const missing = Object.values(fields)
      .filter((field) => !field.args.some((arg) => arg.name === "campaignId"))
      .map((field) => field.name);
    // A subscription without one could not be ended when a member is removed
    // or a campaign archived; give it a campaignId or extend the registry.
    expect(missing).toEqual([]);
  });
});

describe("publishers", () => {
  it("publish on the single revocation scope", () => {
    const publish = vi.fn();
    const context = { pubSub: { publish } };

    publishSessionsRevoked(context, "u1");
    publishSessionsRevoked(context, null);
    publishMembershipEnded(context, "u1", "c1", "LEFT");
    publishCampaignArchived(context, "c1");

    expect(publish.mock.calls).toEqual([
      [
        "accessRevoked",
        ACCESS_REVOKED_SCOPE,
        { kind: "SESSION", userId: "u1" },
      ],
      [
        "accessRevoked",
        ACCESS_REVOKED_SCOPE,
        { kind: "MEMBERSHIP", userId: "u1", campaignId: "c1", reason: "LEFT" },
      ],
      [
        "accessRevoked",
        ACCESS_REVOKED_SCOPE,
        { kind: "CAMPAIGN", campaignId: "c1", reason: "ARCHIVED" },
      ],
    ]);
  });
});

describe("listenForRevocations", () => {
  it("hands every event to the registry until stopped", async () => {
    const queue: AccessRevokedPayload[] = [];
    let wake: (() => void) | null = null;
    let returned = false;
    const iterator: AsyncIterator<AccessRevokedPayload> = {
      async next() {
        while (queue.length === 0 && !returned) {
          await new Promise<void>((r) => (wake = r));
        }
        if (returned) return { done: true, value: undefined };
        return { done: false, value: queue.shift()! };
      },
      async return() {
        returned = true;
        wake?.();
        return { done: true, value: undefined };
      },
    };
    const subscribe = vi.fn(() => ({ [Symbol.asyncIterator]: () => iterator }));
    const registry = new LiveOperationRegistry();
    const handle = vi.spyOn(registry, "handle");

    const stop = listenForRevocations({ subscribe } as never, registry);
    expect(subscribe).toHaveBeenCalledWith(
      "accessRevoked",
      ACCESS_REVOKED_SCOPE,
    );

    queue.push({ kind: "SESSION", userId: "u1" });
    wake?.();
    await vi.waitFor(() => expect(handle).toHaveBeenCalledTimes(1));

    stop();
    queue.push({ kind: "SESSION", userId: "u2" });
    wake?.();
    await new Promise((r) => setTimeout(r, 10));
    expect(handle).toHaveBeenCalledTimes(1);
  });
});
