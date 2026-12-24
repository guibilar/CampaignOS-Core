import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import { requireNoteViewer } from "../guards";
import { toNotePage } from "../page";

export interface NotePageGraphQLArgs {
  campaignId: string;
  first?: number | null;
  after?: string | null;
}

export const Query = {
  note: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const note = await context.noteService.getNote(args.id);
      await requireNoteViewer(context, note);
      return note;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  notes: async (
    _parent: unknown,
    args: NotePageGraphQLArgs,
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignMember(context, args.campaignId);
      // Through the request cache, not the service: aliases make each root
      // selection its own resolver call, so a document of 250 `notes` aliases
      // was 250 concurrent reads of whole Notes — content and all. Memoized
      // per (campaign, viewer, page), they share one read.
      //
      // Visibility is applied by the repository, inside the query and before
      // the page limit — not here, on the returned page. Filtering afterwards
      // is what used to make newest notes vanish and a Player's list shrink.
      return await context.requestCache.listNotes(
        context.noteService,
        args.campaignId,
        { userId: membership.UserId, role: membership.Role },
        toNotePage(args),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  noteRoots: async (
    _parent: unknown,
    args: NotePageGraphQLArgs,
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireCampaignMember(context, args.campaignId);
      return await context.requestCache.listNoteRoots(
        context.noteService,
        args.campaignId,
        { userId: membership.UserId, role: membership.Role },
        toNotePage(args),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
