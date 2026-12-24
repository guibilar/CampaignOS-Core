import { NoteVisibility } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import { requirePlayableCampaign } from "../../../campaignMembers/graphql/guards";
import type { UpdateNoteDto } from "../../application/NoteService";
import {
  requireAuthorableVisibility,
  requireNoteCreator,
  requireNoteWriter,
  requireViewableParent,
} from "../guards";

export const Mutation = {
  createNote: async (
    _parent: unknown,
    args: {
      input: {
        campaignId: string;
        title: string;
        content?: string;
        parentNoteId?: string;
        visibility?: NoteVisibility;
        recipientIds?: string[];
      };
    },
    context: GraphQLContext,
  ) => {
    try {
      const membership = await requireNoteCreator(
        context,
        args.input.campaignId,
      );
      requireAuthorableVisibility(
        membership,
        args.input.visibility ?? NoteVisibility.SHARED,
      );
      if (args.input.visibility === NoteVisibility.TARGETED) {
        // TARGETED means "revealed to specific players" — meaningless in a
        // scenario workspace, which has no players to target.
        await requirePlayableCampaign(context, args.input.campaignId);
      }
      if (args.input.parentNoteId) {
        await requireViewableParent(context, args.input.parentNoteId);
      }
      return await context.noteService.createNote({
        ...args.input,
        authorId: membership.UserId.toString(),
      });
    } catch (error) {
      toGraphQLError(error);
    }
  },

  updateNote: async (
    _parent: unknown,
    args: { input: UpdateNoteDto },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const note = await context.noteService.getNote(args.input.id);
      const membership = await requireNoteWriter(context, note);
      if (
        args.input.visibility !== undefined ||
        args.input.recipientIds !== undefined
      ) {
        requireAuthorableVisibility(
          membership,
          args.input.visibility ?? note.Visibility,
        );
      }
      if (args.input.visibility === NoteVisibility.TARGETED) {
        await requirePlayableCampaign(context, note.CampaignId);
      }
      return await context.noteService.updateNote(args.input);
    } catch (error) {
      toGraphQLError(error);
    }
  },

  deleteNote: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const note = await context.noteService.getNote(args.id);
      const membership = await requireNoteWriter(context, note);
      const deletedNoteIds = await context.noteService.deleteNote(args.id, {
        userId: membership.UserId,
        role: membership.Role,
      });
      // After the delete, not inside it: the notes are already gone for
      // every reader, and a file that fails to unlink must not undo that.
      await context.attachmentService.deleteForNotes(deletedNoteIds);
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },

  moveNote: async (
    _parent: unknown,
    args: { id: string; parentNoteId?: string | null },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const note = await context.noteService.getNote(args.id);
      await requireNoteWriter(context, note);
      if (args.parentNoteId) {
        await requireViewableParent(context, args.parentNoteId);
      }
      return await context.noteService.moveNote(
        args.id,
        args.parentNoteId ?? null,
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
