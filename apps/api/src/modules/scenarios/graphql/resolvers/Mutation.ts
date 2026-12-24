import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireWithinCloneRateLimit } from "../../../../graphql/rateLimitGuard";
import { requireUnrestrictedCredential } from "../../../auth/graphql/guards";
import {
  requireCampaignInTokenScope,
  requireCampaignRole,
} from "../../../campaignMembers/graphql/guards";
import type {
  CopyCampaignAsScenarioDTO,
  CreateCampaignFromScenarioDTO,
  CreateScenarioDTO,
} from "../../application/ScenarioService";

export const Mutation = {
  createScenario: async (
    _parent: unknown,
    args: { input: CreateScenarioDTO },
    context: GraphQLContext,
  ) => {
    try {
      // A new campaign is outside any campaign-restricted token's scope by
      // definition, so such a token may not create one — the same rule
      // createCampaign follows.
      const currentUser = requireUnrestrictedCredential(context);
      return await context.scenarioService.createScenario(
        args.input,
        currentUser.Id.toString(),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  copyCampaignAsScenario: async (
    _parent: unknown,
    args: { input: CopyCampaignAsScenarioDTO },
    context: GraphQLContext,
  ) => {
    try {
      // Only the OWNER may snapshot a campaign's prep into a scenario —
      // same bar as every other whole-campaign operation. And the copy is a
      // new campaign, which a campaign-restricted token may not create.
      requireUnrestrictedCredential(context);
      const membership = await requireCampaignRole(
        context,
        args.input.campaignId,
        "MANAGE_CAMPAIGN_SETTINGS",
      );
      await requireWithinCloneRateLimit(context, membership.UserId.toString());
      return await context.scenarioService.copyCampaignAsScenario(
        args.input,
        membership.UserId.toString(),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  createCampaignFromScenario: async (
    _parent: unknown,
    args: { input: CreateCampaignFromScenarioDTO },
    context: GraphQLContext,
  ) => {
    try {
      // Ownership is checked in the service (a foreign scenario 404s so its
      // existence doesn't leak) — no membership guard here on purpose. A
      // campaign-restricted API token is still held to its scope: the
      // scenario is a campaign, and cloning reads all of it. The result is a
      // new campaign outside any restricted scope, so a restricted token may
      // not run this at all (createCampaign's rule).
      const currentUser = requireUnrestrictedCredential(context);
      requireCampaignInTokenScope(context, args.input.scenarioId);
      await requireWithinCloneRateLimit(context, currentUser.Id.toString());
      return await context.scenarioService.createCampaignFromScenario(
        args.input,
        currentUser.Id.toString(),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
