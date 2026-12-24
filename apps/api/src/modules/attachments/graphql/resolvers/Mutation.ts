import { ForbiddenError, NotFoundError } from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { toGraphQLError } from "../../../../graphql/errors";
import { requireWithinUploadRateLimit } from "../../../../graphql/rateLimitGuard";
import { requireCurrentUser } from "../../../auth/graphql/guards";
import {
  requireNoteViewer,
  requireNoteWriter,
} from "../../../notes/graphql/guards";

export const Mutation = {
  uploadNoteAttachment: async (
    _parent: unknown,
    args: { noteId: string; file: File },
    context: GraphQLContext,
  ) => {
    try {
      const currentUser = requireCurrentUser(context);
      const note = await context.noteService.getNote(args.noteId);
      await requireNoteWriter(context, note);
      await requireWithinUploadRateLimit(context, currentUser.Id.toString());
      return await context.imageStorage.saveAndCommit(
        args.noteId,
        args.file,
        (url) =>
          context.attachmentService.createAttachment({
            noteId: args.noteId,
            url,
            fileName: args.file.name,
            mimeType: args.file.type,
            sizeBytes: args.file.size,
          }),
      );
    } catch (error) {
      toGraphQLError(error);
    }
  },

  deleteAttachment: async (
    _parent: unknown,
    args: { id: string },
    context: GraphQLContext,
  ) => {
    try {
      requireCurrentUser(context);
      const attachment = await context.attachmentService.getAttachment(args.id);
      const note = await context.noteService.getNote(attachment.NoteId);
      // Existence masking only covers callers who cannot even view the note
      // (not a member, or a member the note is hidden from): surfacing FORBIDDEN
      // there would leak that the attachment exists. A caller who CAN view the
      // note already knows it exists, so a view-but-not-edit rejection stays an
      // honest FORBIDDEN rather than being masked as NOT_FOUND.
      try {
        await requireNoteViewer(context, note);
      } catch (error) {
        if (error instanceof ForbiddenError) {
          throw new NotFoundError("Attachment not found.");
        }
        throw error;
      }
      await requireNoteWriter(context, note);
      await context.attachmentService.deleteAttachment(args.id);
      return true;
    } catch (error) {
      toGraphQLError(error);
    }
  },
};
