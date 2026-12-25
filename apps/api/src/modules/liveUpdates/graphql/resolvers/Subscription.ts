import { isStorytellerTier } from "@campaignos/domain";

import type { GraphQLContext } from "../../../../graphql/context";
import type {
  CampaignDataChangedPayload,
  CampaignDataResource,
  ChangeAudience,
} from "../../../../graphql/pubsub";
import { toGraphQLError } from "../../../../graphql/errors";
import { acquireSubscriptionSlot } from "../../../../graphql/subscriptionLimit";
import { currentCampaignMembership } from "../../../../graphql/subscriptionAuth";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import type { CampaignMember } from "@campaignos/domain";

/**
 * Whether this subscriber may be told *which* row changed.
 *
 * Only the id is at stake. The ping itself reaches every member no matter what
 * this answers, and it has to: a row going from PUBLIC to STORYTELLER is
 * precisely the change a Player most needs to hear about, since it is the one
 * that has to make the row disappear from their screen. Withholding the event
 * would freeze it there instead — the same mistake `campaignTimerChanged`
 * avoids by sending a hidden timer as a deletion rather than as silence.
 *
 * So the event always goes out and the id is what narrows. A subscriber who
 * cannot read the row gets "something of this kind changed", re-reads through
 * the ordinary query, and sees exactly what they are allowed to see.
 */
export function mayLearnId(
  audience: ChangeAudience,
  membership: CampaignMember,
  resource: CampaignDataResource,
): boolean {
  // The one level the Storyteller tier does not see through: a handout is
  // read by its author and its recipients (canViewNoteRecord), where a
  // TARGETED relationship is open to every Storyteller. With no recipients
  // left it reads as PRIVATE, which the tier does see.
  if (
    resource === "NOTE" &&
    audience.kind === "TARGETED" &&
    audience.recipientIds.length > 0
  ) {
    return audience.recipientIds.includes(membership.UserId.toString());
  }

  if (isStorytellerTier(membership.Role)) {
    return true;
  }

  switch (audience.kind) {
    case "EVERYONE":
      return true;
    case "TARGETED":
      return audience.recipientIds.includes(membership.UserId.toString());
    case "STORYTELLERS":
      return false;
  }
}

export const Subscription = {
  campaignDataChanged: {
    subscribe: async (
      _parent: unknown,
      args: { campaignId: string; resources?: CampaignDataResource[] | null },
      context: GraphQLContext,
    ) => {
      try {
        // Membership is the whole bar, as it is for the soundscape: what
        // travels here is the fact that the campaign changed, which every
        // member is entitled to know. Which *rows* they may name is decided
        // per event in `resolve`, because it turns on their role rather than
        // on anything the publisher chose.
        const membership = await requireCampaignMember(
          context,
          args.campaignId,
        );

        // Bound concurrent open streams per user (see subscriptionLimit.ts).
        return acquireSubscriptionSlot(
          context,
          membership.UserId.toString(),
          context.pubSub.subscribe("campaignDataChanged", args.campaignId),
        );
      } catch (error) {
        toGraphQLError(error);
      }
    },

    resolve: async (
      payload: CampaignDataChangedPayload,
      args: { resources?: CampaignDataResource[] | null },
      context: GraphQLContext,
    ) => {
      // Re-derived per event rather than trusted from the connect-time
      // context: a member removed, demoted or banned mid-session must stop
      // receiving, and a demotion also narrows which ids they may still be
      // told. See graphql/subscriptionAuth.ts.
      const membership = await currentCampaignMembership(
        context,
        payload.campaignId,
      );

      if (!membership) {
        return null;
      }

      // Filtered here rather than in `subscribe` because the channel is scoped
      // per campaign, not per resource — a client that renders only counters
      // would otherwise wake for every note anyone files.
      if (
        args.resources?.length &&
        !args.resources.includes(payload.resource)
      ) {
        return null;
      }

      const learnsId = mayLearnId(
        payload.audience,
        membership,
        payload.resource,
      );
      const viewerId = membership.UserId.toString();

      return {
        resource: payload.resource,
        action: payload.action,
        id: learnsId ? payload.id : null,
        // Withheld together with the id. Who just wrote a row the reader may
        // not see — a Storyteller's private note, a whisper-only handout — is
        // itself a fact about that row. Kept when the reader is the actor, so
        // a client can still recognise the echo of its own mutation.
        actorUserId:
          learnsId || payload.actorUserId === viewerId
            ? payload.actorUserId
            : null,
      };
    },
  },
};
