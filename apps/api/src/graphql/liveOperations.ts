import {
  GraphQLError,
  Kind,
  type DocumentNode,
  type FragmentDefinitionNode,
  type OperationDefinitionNode,
  type SelectionSetNode,
  type ValueNode,
} from "graphql";

import type { AccessRevokedPayload, PubSub } from "./pubsub";

/** The single scope `accessRevoked` is published under; every instance hears all of it. */
export const ACCESS_REVOKED_SCOPE = "*";

/**
 * Immediate revocation for open subscriptions.
 *
 * Every subscription re-checks its subscriber per event (subscriptionAuth.ts),
 * which is right but lazy: a revoked session or a removed member only took
 * effect when the stream next had something to deliver. On a quiet table that
 * can be never — an idle socket stayed open on a dead credential, and a
 * removed player's desktop sat there "live" with nothing to tell it otherwise.
 *
 * This is the eager half. The transport registers each live operation here,
 * indexed by user and by campaign, and an `accessRevoked` pub/sub event (see
 * AccessRevokedPayload) is answered by looking up exactly the operations it is
 * about — never by scanning every socket — and re-checking them against the
 * database before acting. The re-check is what keeps a stale or duplicated
 * event harmless: a logout elsewhere closes only sockets whose JWT it actually
 * invalidated, a re-added member is not kicked out by a late removal event.
 */

/** The code a client reads off a subscription ended by `endForCampaign`. */
export const CAMPAIGN_ACCESS_ENDED_CODE = "CAMPAIGN_ACCESS_ENDED";

export type CampaignAccessEndedReason = "REMOVED" | "LEFT" | "ARCHIVED";

/**
 * The final result an ended operation delivers before it completes.
 *
 * A GraphQLError instance rather than a plain object: graphql-ws serializes
 * a result's errors with `toJSON()`.
 */
export function campaignAccessEndedResult(
  campaignId: string,
  reason: CampaignAccessEndedReason,
): { errors: GraphQLError[] } {
  return {
    errors: [
      new GraphQLError(
        reason === "ARCHIVED"
          ? "This campaign was archived."
          : "You are no longer a member of this campaign.",
        {
          extensions: { code: CAMPAIGN_ACCESS_ENDED_CODE, reason, campaignId },
        },
      ),
    ],
  };
}

/** One open subscription, as the registry sees it. */
export interface LiveOperation {
  userId: string | null;
  campaignIds: readonly string[];
  /** Operations on one socket share this; a socket is checked once. */
  connection: object;
  /** Whether the credential the socket connected with is still honoured. */
  credentialValid(): Promise<boolean>;
  /** Whether the subscriber is (still) a member of `campaignId`. */
  isMember(campaignId: string): Promise<boolean>;
  /** Closes the whole socket because its credential died (4403). */
  closeForRevokedSession(): void;
  /** Ends this one operation with a final CAMPAIGN_ACCESS_ENDED result. */
  end(campaignId: string, reason: CampaignAccessEndedReason): void;
}

function addTo<K>(
  index: Map<K, Set<LiveOperation>>,
  key: K,
  op: LiveOperation,
): void {
  let set = index.get(key);
  if (!set) {
    set = new Set();
    index.set(key, set);
  }
  set.add(op);
}

function removeFrom<K>(
  index: Map<K, Set<LiveOperation>>,
  key: K,
  op: LiveOperation,
): void {
  const set = index.get(key);
  if (!set) return;
  set.delete(op);
  if (set.size === 0) index.delete(key);
}

export class LiveOperationRegistry {
  private readonly byUser = new Map<string, Set<LiveOperation>>();
  private readonly byCampaign = new Map<string, Set<LiveOperation>>();

  /** Registers `op`; the returned function unregisters it (idempotent). */
  add(op: LiveOperation): () => void {
    if (op.userId) addTo(this.byUser, op.userId, op);
    for (const campaignId of op.campaignIds) {
      addTo(this.byCampaign, campaignId, op);
    }

    let removed = false;
    return () => {
      if (removed) return;
      removed = true;
      if (op.userId) removeFrom(this.byUser, op.userId, op);
      for (const campaignId of op.campaignIds) {
        removeFrom(this.byCampaign, campaignId, op);
      }
    };
  }

  /** For tests and diagnostics. */
  size(): number {
    let total = 0;
    for (const set of this.byUser.values()) total += set.size;
    return total;
  }

  /**
   * Acts on one revocation event. Resolves with how many sockets were closed
   * or operations ended, which is what the tests assert on.
   *
   * A check that throws (the database blipped) is skipped rather than acted
   * on: the per-event re-check still stands behind it, so the failure mode is
   * the old lazy behaviour, not a socket closed on a guess.
   */
  async handle(event: AccessRevokedPayload): Promise<number> {
    switch (event.kind) {
      case "SESSION":
        return this.revokeSessions(event.userId);
      case "MEMBERSHIP":
        return this.endMembership(event.userId, event.campaignId, event.reason);
      case "CAMPAIGN":
        return this.endCampaign(event.campaignId, event.reason);
    }
  }

  private async revokeSessions(userId: string): Promise<number> {
    const ops = [...(this.byUser.get(userId) ?? [])];
    // One check per socket: every operation on it rides the same handshake
    // credential.
    const bySocket = new Map<object, LiveOperation>();
    for (const op of ops) {
      if (!bySocket.has(op.connection)) bySocket.set(op.connection, op);
    }

    let closed = 0;
    await Promise.all(
      [...bySocket.values()].map(async (op) => {
        try {
          if (!(await op.credentialValid())) {
            op.closeForRevokedSession();
            closed += 1;
          }
        } catch (error) {
          console.error("[liveOperations] credential re-check failed", error);
        }
      }),
    );
    return closed;
  }

  private async endMembership(
    userId: string,
    campaignId: string,
    reason: CampaignAccessEndedReason,
  ): Promise<number> {
    const ops = [...(this.byUser.get(userId) ?? [])].filter((op) =>
      op.campaignIds.includes(campaignId),
    );
    if (ops.length === 0) return 0;

    try {
      // Membership is per (user, campaign), so one lookup answers for all.
      if (await ops[0]!.isMember(campaignId)) return 0;
    } catch (error) {
      console.error("[liveOperations] membership re-check failed", error);
      return 0;
    }

    for (const op of ops) op.end(campaignId, reason);
    return ops.length;
  }

  private endCampaign(
    campaignId: string,
    reason: CampaignAccessEndedReason,
  ): number {
    const ops = [...(this.byCampaign.get(campaignId) ?? [])];
    for (const op of ops) op.end(campaignId, reason);
    return ops.length;
  }
}

function valueOf(
  node: ValueNode,
  variables: Record<string, unknown> | null | undefined,
  defaults: ReadonlyMap<string, ValueNode>,
): unknown {
  if (node.kind === Kind.VARIABLE) {
    const name = node.name.value;
    const supplied = variables?.[name];
    if (supplied !== undefined) return supplied;
    // graphql-js applies a declared default when the variable is omitted, so
    // `($c: ID! = "camp-1")` subscribes to camp-1 — and must be indexed as it.
    const fallback = defaults.get(name);
    return fallback && fallback.kind === Kind.STRING
      ? fallback.value
      : undefined;
  }
  if (node.kind === Kind.STRING) return node.value;
  return undefined;
}

/**
 * The campaign ids a subscription document is scoped to: every root field's
 * `campaignId` argument, literal or variable. Every Subscription field in the
 * schema takes one (liveOperations.test.ts pins that), so this is the
 * index the registry needs without each resolver reporting it.
 */
export function operationCampaignIds(
  document: DocumentNode,
  operationName: string | null | undefined,
  variables: Record<string, unknown> | null | undefined,
): string[] {
  const operations = document.definitions.filter(
    (d): d is OperationDefinitionNode => d.kind === Kind.OPERATION_DEFINITION,
  );
  const operation = operationName
    ? operations.find((o) => o.name?.value === operationName)
    : operations[0];
  if (!operation) return [];

  const defaults = new Map<string, ValueNode>();
  for (const definition of operation.variableDefinitions ?? []) {
    if (definition.defaultValue) {
      defaults.set(definition.variable.name.value, definition.defaultValue);
    }
  }

  const fragments = new Map<string, FragmentDefinitionNode>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      fragments.set(definition.name.value, definition);
    }
  }

  // Root fields reached through inline fragments and named spreads count too:
  // `subscription { ...F } fragment F on Subscription { campaignDataChanged(…) }`
  // used to register with no campaign at all, so removing that member or
  // archiving the campaign never ended the stream.
  const ids = new Set<string>();
  const visit = (selectionSet: SelectionSetNode, seen: Set<string>): void => {
    for (const selection of selectionSet.selections) {
      if (selection.kind === Kind.FIELD) {
        for (const arg of selection.arguments ?? []) {
          if (arg.name.value !== "campaignId") continue;
          const value = valueOf(arg.value, variables, defaults);
          if (typeof value === "string" && value.length > 0) ids.add(value);
        }
      } else if (selection.kind === Kind.INLINE_FRAGMENT) {
        visit(selection.selectionSet, seen);
      } else {
        const name = selection.name.value;
        const fragment = fragments.get(name);
        if (!fragment || seen.has(name)) continue;
        seen.add(name);
        visit(fragment.selectionSet, seen);
      }
    }
  };
  visit(operation.selectionSet, new Set());
  return [...ids];
}

/** The part of the request context the publishers below need. */
interface Publisher {
  pubSub: Pick<PubSub, "publish">;
}

/**
 * Called by every mutation that ends a user's sessions or API tokens: logout,
 * password change and reset, email change, account deletion, ban, token
 * revocation. Each instance then re-checks that user's open sockets and closes
 * the ones whose credential is gone (4403).
 *
 * After the write has committed, never before: the receiver re-reads the
 * credential and would otherwise find it still valid and leave the socket open.
 */
export function publishSessionsRevoked(
  context: Publisher,
  userId: string | null | undefined,
): void {
  if (!userId) return;
  context.pubSub.publish("accessRevoked", ACCESS_REVOKED_SCOPE, {
    kind: "SESSION",
    userId,
  });
}

/** After a member is removed from (or leaves) a campaign. */
export function publishMembershipEnded(
  context: Publisher,
  userId: string,
  campaignId: string,
  reason: "REMOVED" | "LEFT",
): void {
  context.pubSub.publish("accessRevoked", ACCESS_REVOKED_SCOPE, {
    kind: "MEMBERSHIP",
    userId,
    campaignId,
    reason,
  });
}

/** After a campaign is archived: every open desktop on it is sent home. */
export function publishCampaignArchived(
  context: Publisher,
  campaignId: string,
): void {
  context.pubSub.publish("accessRevoked", ACCESS_REVOKED_SCOPE, {
    kind: "CAMPAIGN",
    campaignId,
    reason: "ARCHIVED",
  });
}

/**
 * Feeds every `accessRevoked` event this instance hears into `registry`.
 * Returns a stop function (for shutdown and tests).
 *
 * One listener per process, on one scope — the per-user and per-campaign
 * lookup happens in the registry, so an event costs a map lookup here, not a
 * pass over every socket.
 */
export function listenForRevocations(
  pubSub: Pick<PubSub, "subscribe">,
  registry: LiveOperationRegistry,
): () => void {
  const stream = pubSub.subscribe("accessRevoked", ACCESS_REVOKED_SCOPE);
  const iterator = stream[Symbol.asyncIterator]();
  let stopped = false;

  void (async () => {
    while (!stopped) {
      let result: IteratorResult<AccessRevokedPayload>;
      try {
        result = await iterator.next();
      } catch (error) {
        // The per-event checks still stand behind this, so the failure mode
        // is the old, lazy revocation — logged, not fatal.
        console.error("[liveOperations] revocation listener failed", error);
        return;
      }
      if (result.done) return;
      registry.handle(result.value).catch((error: unknown) => {
        console.error("[liveOperations] revocation failed", error);
      });
    }
  })();

  return () => {
    stopped = true;
    void Promise.resolve(iterator.return?.()).catch(() => {});
  };
}
