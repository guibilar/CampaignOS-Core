import { ValidationError } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import {
  type SealedCursorScope,
  sealCursor,
  unsealCursor,
} from "../../../../graphql/sealedCursor";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import { canViewDiceRollForMember, mayReadEntityRollFeed } from "../guards";

export const Query = {
  campaignDiceRolls: async (
    _parent: unknown,
    args: {
      campaignId: string;
      before?: string | null;
      limit?: number | null;
      entityId?: string | null;
    },
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignMember(context, args.campaignId);

      // An entity-scoped feed is refused outright — an empty page, the same
      // one an unknown id gets — unless the viewer may see that entity. Runs
      // before the cursor is looked at.
      if (!(await mayReadEntityRollFeed(context, membership, args.entityId))) {
        return { rolls: [], hasMore: false, nextBefore: null };
      }

      const cursorScope: SealedCursorScope = {
        feed: "diceRolls",
        campaignId: args.campaignId,
        viewerId: membership.UserId.toString(),
      };

      // Filtering, refilling and what `hasMore` may say all live in the
      // service (DiceRollService.listVisibleCampaignRolls); the per-roll rule
      // is the guard the subscription uses too.
      const page = await context.diceRollService.listVisibleCampaignRolls({
        campaignId: args.campaignId,
        before: args.before ? unsealBefore(args.before, cursorScope) : null,
        limit: args.limit,
        entityId: args.entityId,
        canView: (roll) => canViewDiceRollForMember(context, membership, roll),
        onRowsExamined: (rows) => context.executionBudget?.spend(rows),
      });

      return {
        rolls: page.rolls,
        hasMore: page.hasMore,
        // A position inside a run of rolls the viewer may not read goes out
        // sealed, so it moves the client past the run without saying where
        // the run ends.
        nextBefore: !page.resume
          ? null
          : page.resume.mustSeal
            ? sealCursor(page.resume.cursor, cursorScope)
            : page.resume.cursor,
      };
    } catch (error) {
      toGraphQLError(error);
    }
  },
};

// Accepts a plain cursor (including the legacy bare timestamp, which the
// service decodes) or one this feed sealed for the same campaign and viewer.
function unsealBefore(value: string, scope: SealedCursorScope): string {
  const plain = unsealCursor(value, scope);
  if (plain === null) {
    throw new ValidationError("Malformed dice roll cursor.");
  }
  return plain;
}
