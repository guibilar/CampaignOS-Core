import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import {
  assertPluginMatchesCampaignSystem,
  pluginStateViewer,
} from "../guards";

export const Query = {
  pluginState: async (
    _parent: unknown,
    args: { campaignId: string; pluginId: string; key: string },
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignMember(context, args.campaignId);

      const campaign = await context.campaignService.getCampaignById(
        args.campaignId,
      );
      assertPluginMatchesCampaignSystem(campaign, args.pluginId);

      const handler = context.pluginStateHandlerRegistry.find(
        args.pluginId,
        args.key,
      );
      if (!handler) {
        return null;
      }

      // Any campaign member may read a plugin's shared state — the Combat
      // window is a table-wide surface, so a role gate here would take it away
      // from the players it exists for. What the state *contains* is another
      // matter: it names entities by id, and a Storyteller-only monster's id
      // is not campaign-public. Membership decides access, the viewer decides
      // contents (see ../guards and plugin-sdk's PluginStateViewer).
      const viewer = await pluginStateViewer(
        context,
        args.campaignId,
        membership,
      );
      const state = handler.redactForViewer(
        await handler.load(args.campaignId),
        viewer,
      );

      return {
        campaignId: args.campaignId,
        pluginId: args.pluginId,
        key: args.key,
        state,
      };
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
