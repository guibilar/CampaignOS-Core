import {
  canEditNote,
  canViewNote,
  NotePageCursor,
  type Note as DomainNote,
} from "@campaignos/domain";
import type { GraphQLContext } from "../../../../graphql/context";
import { requireCampaignMember } from "../../../campaignMembers/graphql/guards";
import { toNotePage } from "../page";

async function visibleParent(
  note: DomainNote,
  context: GraphQLContext,
): Promise<DomainNote | null> {
  const parent = await context.requestCache.findParentNote(
    context.noteService,
    note,
  );

  if (!parent) {
    return null;
  }

  const membership = await requireCampaignMember(context, note.CampaignId);

  return canViewNote(parent, membership.UserId, membership.Role)
    ? parent
    : null;
}

export const Note = {
  id: (note: DomainNote) => note.Id.toString(),
  campaignId: (note: DomainNote) => note.CampaignId,
  authorId: (note: DomainNote) => note.AuthorId.toString(),
  title: (note: DomainNote) => note.Title,
  content: (note: DomainNote) => note.Content,
  // Redacted, not merely un-joined: `parent` already returns null for a
  // parent the viewer cannot read, but the raw id used to be served here
  // regardless — handing a Player the id of a Storyteller's PRIVATE note
  // (and confirming one exists above theirs). A child of a hidden parent
  // reads as a root, which is how the explorer tree already treats it.
  parentNoteId: async (
    note: DomainNote,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    const parent = await visibleParent(note, context);

    return parent ? parent.Id.toString() : null;
  },
  parent: (note: DomainNote, _args: unknown, context: GraphQLContext) =>
    visibleParent(note, context),
  // Whether the note is filed under a parent the viewer cannot see (or one
  // that was deleted). parentNoteId reads null then, so a client could not
  // tell such a note from a real root — and refused to move it to the root,
  // stranding a Player's own sub-note under a Storyteller note that later
  // went PRIVATE. Answered only to someone who may move the note: telling
  // anyone else would confirm a hidden note exists above it, the very thing
  // the parentNoteId redaction withholds.
  hasHiddenParent: async (
    note: DomainNote,
    _args: unknown,
    context: GraphQLContext,
  ) => {
    if (note.ParentNoteId === null) {
      return false;
    }
    const membership = await requireCampaignMember(context, note.CampaignId);
    if (!canEditNote(note, membership.UserId, membership.Role)) {
      return false;
    }
    return (await visibleParent(note, context)) === null;
  },
  children: async (
    note: DomainNote,
    args: { first?: number | null; after?: string | null },
    context: GraphQLContext,
  ) => {
    const membership = await requireCampaignMember(context, note.CampaignId);

    // Visibility is applied by the repository, inside the query and before the
    // page limit - not on the returned page.
    return context.noteService.listVisibleChildren(
      note.CampaignId,
      note.Id.toString(),
      { userId: membership.UserId, role: membership.Role },
      toNotePage(args),
    );
  },
  visibility: (note: DomainNote) => note.Visibility,
  recipientIds: (note: DomainNote) =>
    note.RecipientIds.map((userId) => userId.toString()),
  createdAt: (note: DomainNote) => note.CreatedAt.toISOString(),
  updatedAt: (note: DomainNote) => note.UpdatedAt.toISOString(),
  pageCursor: (note: DomainNote) =>
    NotePageCursor.encode({
      createdAt: note.CreatedAt,
      id: note.Id.toString(),
    }),
  deletedAt: (note: DomainNote) => note.DeletedAt?.toISOString() ?? null,
};
