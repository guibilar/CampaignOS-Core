import {
  filterEntitiesByAccess,
  type Note as DomainNote,
} from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import { filterViewableNotes } from "../../../notes/graphql/guards";
import { toNotePage } from "../../../notes/graphql/page";

/**
 * All three fields are cycles back into the note graph — linkedNotes and
 * backlinks return Notes directly, linkedEntities returns Entities whose own
 * `backlinks` field returns Notes — so a single query can reach the same note
 * along many different paths. Every lookup therefore goes through the
 * per-request cache (graphql/requestCache.ts) rather than straight to the
 * service: one read per distinct note id per request, however many paths
 * arrive at it. The visibility filtering below stays per call, since it
 * depends on the *parent* note's campaign, not only on the id being looked up.
 */
export const Note = {
  linkedEntities: async (
    note: DomainNote,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    const entities = await context.requestCache.listLinkedEntities(
      context.noteService,
      note.Id.toString(),
    );
    const membership = await requireCampaignMember(context, note.CampaignId);

    return filterEntitiesByAccess(
      entities,
      membership.Role,
      membership.UserId.toString(),
    );
  },

  linkedNotes: async (
    note: DomainNote,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    const notes = await context.requestCache.listLinkedNotes(
      context.noteService,
      note.Id.toString(),
    );

    return filterViewableNotes(context, note.CampaignId, notes);
  },

  backlinks: async (
    note: DomainNote,
    args: { first?: number | null; after?: string | null },
    context: GraphQLContext,
  ) => {
    const membership = await requireCampaignMember(context, note.CampaignId);

    // Visibility is applied by the repository, inside the query and before the
    // page limit - not on the returned page.
    return context.requestCache.listNoteBacklinks(
      context.noteService,
      note.CampaignId,
      note.Id.toString(),
      { userId: membership.UserId, role: membership.Role },
      toNotePage(args),
    );
  },
};
