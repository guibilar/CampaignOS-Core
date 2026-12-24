import { canViewEntity, isStorytellerTier } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import { requireRelationshipViewer } from "../guards";

/** Default and hard per-request page size. */
export const RELATIONSHIPS_PAGE_SIZE = 500;

export const Query = {
  relationship: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const relationship = await context.relationshipService.getRelationship(
        args.id,
      );
      await requireCampaignMember(context, relationship.CampaignId);
      await requireRelationshipViewer(context, relationship);
      return relationship;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  relationships: async (
    _parent: unknown,
    args: {
      campaignId: string;
      entityId?: string | null;
      first?: number | null;
      after?: string | null;
    },
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignMember(context, args.campaignId);

      // Participation oracle (KAN-238): an entity-scoped lookup filters by the
      // supplied entityId *before* the endpoint-visibility redaction below, so
      // a visibility-restricted role (PLAYER/OBSERVER) that already holds a
      // still-secret entity's id could confirm it takes part in a relationship
      // — the concealed-endpoint rule deliberately lets such a row survive the
      // endpoint rule with that side blanked out, which is exactly what
      // leaks here. Gate on the *supplied* entity's own visibility up front:
      // if the caller can't view the entity, they get nothing to correlate.
      // Storyteller-tier roles (canViewVisibility(PRIVATE) === true) see every
      // entity, so this changes nothing for them.
      if (args.entityId && !isStorytellerTier(membership.Role)) {
        const entity = await context.requestCache.findEntity(args.entityId);

        if (
          !entity ||
          !canViewEntity(entity, membership.Role, membership.UserId.toString())
        ) {
          return [];
        }
      }

      // Both halves of the visibility rule (the relationship's own level and
      // its endpoints) are applied by the repository inside the query, before
      // the page limit - not here on the returned page. Filtering afterwards
      // is what made the newest relationships vanish past 500 and shrank a
      // Player's list. Through the request cache so aliased root selections
      // collapse to one read (see requestCache.listNotes).
      return await context.requestCache.listRelationships(
        context.relationshipService,
        args.campaignId,
        { userId: membership.UserId.toString(), role: membership.Role },
        {
          limit: Math.min(
            Math.max(args.first ?? RELATIONSHIPS_PAGE_SIZE, 1),
            RELATIONSHIPS_PAGE_SIZE,
          ),
          afterId: args.after ?? undefined,
          entityId: args.entityId ?? undefined,
        },
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
