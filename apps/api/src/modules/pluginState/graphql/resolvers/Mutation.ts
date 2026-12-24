import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  hasPermission,
} from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import {
  requireCampaignMember,
  requirePlayableCampaign,
} from "../../../campaignMembers/graphql/guards";
import {
  assertPluginMatchesCampaignSystem,
  pluginStateScope,
  pluginStateViewer,
} from "../guards";

/**
 * Cap on the raw argument blob, checked before it reaches a plugin handler.
 * Mirrors map's MAX_GEOMETRY_JSON_LENGTH: rejected before being parsed and
 * heap-materialized.
 *
 * There is deliberately no cap on the *returned* state any more. One used to
 * run after invoke, to keep the published payload under NOTIFY's 8000 bytes —
 * but by then the handler's write had committed, so a fight past ~19
 * combatants saved every action and reported each one as a failure, and the
 * table never heard about it. The payload now travels by reference on the
 * Postgres driver (channelCodecs), so its size no longer reaches the bus.
 */
const MAX_PLUGIN_STATE_ARGS_LENGTH = 50_000;

export const Mutation = {
  mutatePluginState: async (
    _parent: unknown,
    args: {
      campaignId: string;
      pluginId: string;
      key: string;
      method: string;
      argsJson: string;
    },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireCurrentUser(context);
      const membership = await requireCampaignMember(context, args.campaignId);
      // Writers reach every method, as they always have — the same gate as
      // updateEntity (EDIT_ENTITY). No requirePlayableCampaign for them:
      // plugin state (a combat encounter) is prep a Storyteller may rehearse
      // in a scenario workspace, and with no players there it reveals
      // nothing to anyone.
      const isWriter = hasPermission(membership.Role, "EDIT_ENTITY");

      if (!isWriter) {
        // Anyone else only for a method the plugin's own registration lists
        // as a member method (a Player answering an attack on their own
        // character), and only with a role that acts at the table — the
        // permission a dice roll needs, which an Observer lacks. Checked
        // before anything about the plugin is looked at, so a refusal says
        // the same thing whichever slot or method was named. What the
        // member may do *inside* the method is the handler's call: it gets
        // the actor below.
        if (
          !hasPermission(membership.Role, "CREATE_DICE_ROLL") ||
          !context.pluginStateHandlerRegistry.isMemberMethod(
            args.pluginId,
            args.key,
            args.method,
          )
        ) {
          throw new ForbiddenError(
            "Your role does not allow you to perform this action.",
          );
        }
        // A member's move is play, and a scenario has no players.
        await requirePlayableCampaign(context, args.campaignId);
      }

      if (args.argsJson.length > MAX_PLUGIN_STATE_ARGS_LENGTH) {
        throw new ValidationError('"argsJson" is too large.');
      }

      const campaign = await context.campaignService.getCampaignById(
        args.campaignId,
      );
      assertPluginMatchesCampaignSystem(campaign, args.pluginId);

      const handler = context.pluginStateHandlerRegistry.find(
        args.pluginId,
        args.key,
      );
      if (!handler) {
        throw new NotFoundError(
          `No state handler registered for plugin "${args.pluginId}" key "${args.key}".`,
        );
      }

      const state = await handler.invoke(
        args.campaignId,
        args.method,
        args.argsJson,
        { userId: currentUser.Id.toString(), isWriter },
      );
      const result = {
        campaignId: args.campaignId,
        pluginId: args.pluginId,
        key: args.key,
        state,
      };

      // The published copy fans out to the whole table, so
      // pluginStateChanged.resolve narrows it per subscriber.
      context.pubSub.publish(
        "pluginStateChanged",
        pluginStateScope(args.campaignId, args.pluginId, args.key),
        result,
      );

      // The caller's own copy: a writer sees every entity, so redacting it
      // would be a no-op. A member who reached a member method gets the same
      // projection the pluginState query would give them — the mutation must
      // not be a way round the read path's redaction.
      if (isWriter) {
        return result;
      }
      return {
        ...result,
        state: handler.redactForViewer(
          state,
          await pluginStateViewer(context, args.campaignId, membership),
        ),
      };
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
