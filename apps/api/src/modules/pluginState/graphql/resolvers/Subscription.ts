import type { GraphQLContext } from "../../../../graphql/context";
import type { PluginStateChangedPayload } from "../../../../graphql/pubsub";
import { toGraphQLError } from "../../../../graphql/errors";
import { acquireSubscriptionSlot } from "../../../../graphql/subscriptionLimit";
import { currentCampaignMembership } from "../../../../graphql/subscriptionAuth";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import {
  assertPluginMatchesCampaignSystem,
  livePluginStateViewer,
  pluginStateScope,
} from "../guards";

export const Subscription = {
  pluginStateChanged: {
    subscribe: async (
      _parent: unknown,
      args: { campaignId: string; pluginId: string; key: string },
      context: GraphQLContext,
    ) => {
      try {
        // Any campaign member may watch — write access is gated separately
        // on mutatePluginState.
        await requireCampaignMember(context, args.campaignId);

        const campaign = await context.campaignService.getCampaignById(
          args.campaignId,
        );
        assertPluginMatchesCampaignSystem(campaign, args.pluginId);
      } catch (error) {
        toGraphQLError(error);
      }

      // requireCampaignMember succeeding guarantees context.currentUser is set.
      const currentUserId = context.currentUser!.Id.toString();

      // Bound concurrent open streams per user (see subscriptionLimit.ts) so
      // the slot is released when yoga tears the stream down on disconnect.
      return acquireSubscriptionSlot(
        context,
        currentUserId,
        context.pubSub.subscribe(
          "pluginStateChanged",
          pluginStateScope(args.campaignId, args.pluginId, args.key),
        ),
      );
    },
    // The guard above ran once, when the connection opened. Re-checked per
    // event so a member removed or banned mid-stream stops receiving table
    // state; null drops the event for this subscriber without erroring.
    //
    // One event is published per mutation and then fanned out to every
    // subscriber, so the payload is written by a Storyteller and read by the
    // whole table — the same entity-id exposure Query.pluginState narrows has
    // to be narrowed again here, per subscriber, or the live channel simply
    // re-opens it. An unregistered handler can't be redacted and so isn't
    // forwarded at all: state nothing claims to own is state nobody can vouch
    // for.
    resolve: async (
      payload: PluginStateChangedPayload,
      _args: unknown,
      context: GraphQLContext,
    ): Promise<PluginStateChangedPayload | null> => {
      const membership = await currentCampaignMembership(
        context,
        payload.campaignId,
      );

      if (!membership) {
        return null;
      }

      const handler = context.pluginStateHandlerRegistry.find(
        payload.pluginId,
        payload.key,
      );

      // Nothing to load a by-reference payload with, so what the slot holds is
      // unknown. Dropped: `state: null` would tell the client it was cleared.
      if (payload.stateByReference && !handler) {
        return null;
      }

      // A by-reference payload (the Postgres driver) carries no state, so the
      // slot is re-read here. That can be newer than what was published, which
      // only ever moves a subscriber forward — the same convergence
      // soundscapeChanged relies on.
      const state =
        payload.stateByReference && handler
          ? await handler.load(payload.campaignId)
          : payload.state;
      const scope = {
        campaignId: payload.campaignId,
        pluginId: payload.pluginId,
        key: payload.key,
      };

      if (state === null) {
        return { ...scope, state: null };
      }

      if (!handler) {
        return null;
      }

      const viewer = await livePluginStateViewer(
        context,
        payload.campaignId,
        membership,
      );

      return {
        ...scope,
        state: handler.redactForViewer(state, viewer),
      };
    },
  },
};
