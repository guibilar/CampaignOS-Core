import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireEntityWriter } from "../../../entities/graphql/guards";

export const Mutation = {
  addTagToEntity: async (
    _parent: unknown,
    args: { entityId: string; name: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireEntityWriter(context, args.entityId);
      const result = await context.tagService.addTagToEntity(
        args.entityId,
        args.name,
      );
      context.requestCache.forgetEntityTags(args.entityId);
      return result;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  removeTagFromEntity: async (
    _parent: unknown,
    args: { entityId: string; tagId: string },
    context: GraphQLContext,
  ) => {
    try {
      await requireEntityWriter(context, args.entityId);
      const result = await context.tagService.removeTagFromEntity(
        args.entityId,
        args.tagId,
      );
      context.requestCache.forgetEntityTags(args.entityId);
      return result;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
