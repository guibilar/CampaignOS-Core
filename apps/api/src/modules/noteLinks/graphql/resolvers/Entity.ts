import type { Entity as DomainEntity } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import { toNotePage } from "../../../notes/graphql/page";

export const Entity = {
  // Note.linkedEntities -> Entity.backlinks -> Note closes a cycle back into
  // the note graph just as Note.backlinks does, so this read is memoized per
  // entity id through the per-request cache for the same reason — see the
  // comment on noteLinks/graphql/resolvers/Note.ts.
  backlinks: async (
    entity: DomainEntity,
    args: { first?: number | null; after?: string | null },
    context: GraphQLContext,
  ) => {
    const membership = await requireCampaignMember(context, entity.CampaignId);

    // Visibility is applied by the repository, inside the query and before the
    // page limit - not on the returned page.
    return context.requestCache.listEntityBacklinks(
      context.noteService,
      entity.CampaignId,
      entity.Id.toString(),
      { userId: membership.UserId, role: membership.Role },
      toNotePage(args),
    );
  },
};
