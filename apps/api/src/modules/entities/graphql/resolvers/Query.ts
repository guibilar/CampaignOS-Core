import { canViewEntity, EntityFilter, NotFoundError } from "@campaignos/domain";
import type { EntityPageArgs } from "../../application/EntityService";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { requireCampaignRole } from "../../../campaignMembers/graphql/guards";
import { requireEntityWriter } from "../guards";

/** Default and hard per-request page size. */
export const ENTITIES_PAGE_SIZE = 500;

export const Query = {
  entity: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const entity = await context.entityService.getEntity(args.id);
      const membership = await requireCampaignRole(
        context,
        entity.CampaignId,
        "VIEW_ENTITY",
      );

      if (
        !canViewEntity(entity, membership.Role, membership.UserId.toString())
      ) {
        // NOT_FOUND, not FORBIDDEN: a distinct answer would confirm to a
        // member holding a hidden entity's id that the entity exists.
        throw new NotFoundError("Entity not found.");
      }

      return entity;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  entities: async (
    _parent: unknown,
    args: {
      campaignId: string;
      filter?: EntityFilter | null;
      first?: number | null;
      after?: string | null;
    },
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignRole(
        context,
        args.campaignId,
        "VIEW_ENTITY",
      );
      const viewer = {
        userId: membership.UserId.toString(),
        role: membership.Role,
      };
      const page: EntityPageArgs = {
        limit: Math.min(
          Math.max(args.first ?? ENTITIES_PAGE_SIZE, 1),
          ENTITIES_PAGE_SIZE,
        ),
        afterId: args.after ?? undefined,
      };

      // Visibility is applied by the repository, inside the query and before
      // the page limit — not here on the returned page (filtering afterwards
      // is what made the newest entities vanish past 500 and shrank a
      // Player's list). The unfiltered page goes through the request cache so
      // aliased root `entities` selections share one read — see
      // requestCache.listNotes. A filtered call must not touch that cache,
      // since its key carries no filter and a narrower result would be handed
      // back for a broader request.
      return args.filter
        ? await context.entityService.listVisibleEntities(
            args.campaignId,
            viewer,
            page,
            args.filter,
          )
        : await context.requestCache.listEntities(
            context.entityService,
            args.campaignId,
            viewer,
            page,
          );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  // Writer-gated like the mutation it precedes: this reports what a type
  // change would discard, and only someone who could perform the change has
  // any reason to ask.
  entityTypeChangePreview: async (
    _parent: unknown,
    args: { id: string; type: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireEntityWriter(context, args.id);

      return await context.entityService.previewTypeChange(args.id, args.type);
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
