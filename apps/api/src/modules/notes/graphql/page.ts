import type { NotePageArgs } from "../application/NoteService";

/** Default and hard per-request page size for the note lists. */
export const NOTES_PAGE_SIZE = 500;

/** GraphQL `first` / `after` -> a clamped page request. */
export function toNotePage(args: {
  first?: number | null;
  after?: string | null;
}): NotePageArgs {
  return {
    limit: Math.min(
      Math.max(args.first ?? NOTES_PAGE_SIZE, 1),
      NOTES_PAGE_SIZE,
    ),
    afterId: args.after ?? undefined,
  };
}
