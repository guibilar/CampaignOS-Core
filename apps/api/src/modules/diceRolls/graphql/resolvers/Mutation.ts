import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireWithinRateLimit } from "../../../../graphql/rateLimitGuard";
import {
  DICE_ROLL_RATE_LIMIT,
  DICE_ROLL_RATE_WINDOW_MS,
} from "../../../../config/env";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { requirePlayableCampaign } from "../../../campaignMembers/graphql/guards";
import { requireCampaignDiceRoller, requireRollableSession } from "../guards";

export interface RollDiceGroupInput {
  sides: number;
  count: number;
  sign?: number | null;
}

export interface RollDiceInput {
  campaignId: string;
  sessionId?: string | null;
  entityId?: string | null;
  label?: string | null;
  kind?: string | null;
  metadataJson?: string | null;
  groups: RollDiceGroupInput[];
  modifier?: number | null;
}

export const Mutation = {
  rollDice: async (
    _parent: unknown,
    args: { input: RollDiceInput },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireCurrentUser(context);
      await requireCampaignDiceRoller(context, args.input.campaignId);
      // Dice rolls are play-time; a scenario is prep with no players.
      await requirePlayableCampaign(context, args.input.campaignId);

      // The write itself is one small row, but the publish below wakes one
      // GraphQL execution per open campaignDiceRolled stream, so the cost of a
      // call is multiplied by the number of subscribers — and any campaign
      // member, PLAYER included, can make the call. Left unthrottled it is the
      // one event source an attacker can drive in a loop against however many
      // streams he has opened. Placed after the authorization guards so an
      // outsider cannot spend a member's budget by rolling into a campaign he
      // has no part in, matching the order the invite mutations use.
      await requireWithinRateLimit(context, [
        {
          scope: "rollDice:user",
          value: currentUser.Id.toString(),
          limit: DICE_ROLL_RATE_LIMIT,
          windowMs: DICE_ROLL_RATE_WINDOW_MS,
        },
        {
          scope: "rollDice:ip",
          value: context.clientIp,
          limit: DICE_ROLL_RATE_LIMIT,
          windowMs: DICE_ROLL_RATE_WINDOW_MS,
        },
      ]);

      if (args.input.sessionId) {
        const session = await context.sessionService.getSession(
          args.input.sessionId,
        );
        await requireRollableSession(context, session);
      }

      const diceRoll = await context.diceRollService.rollDice({
        sessionId: args.input.sessionId ?? null,
        campaignId: args.input.campaignId,
        rollerUserId: currentUser.Id.toString(),
        entityId: args.input.entityId,
        label: args.input.label,
        kind: args.input.kind,
        metadataJson: args.input.metadataJson,
        groups: args.input.groups.map((group) => ({
          sides: group.sides,
          count: group.count,
          sign: group.sign === -1 ? -1 : 1,
        })),
        modifier: args.input.modifier ?? undefined,
      });

      context.pubSub.publish("campaignDiceRolled", diceRoll.CampaignId, {
        diceRoll,
      });

      return diceRoll;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
