/**
 * The cascade warning both note-delete confirmations show.
 *
 * Deleting a note takes with it the sub-notes the deleter may edit (and
 * theirs, in turn). Sub-notes they may not edit — another player's note, a
 * Storyteller's prep they can't see — are not deleted: the server moves them
 * up to the deleted note's own parent (NoteService.deleteNote). The warning
 * says both halves, and counts only the editable sub-notes it can see — never
 * the hidden ones, which would itself tell a player how much is filed out of
 * their sight.
 */
export function noteDeleteWarning(editableChildCount: number): string {
  const deleted =
    editableChildCount === 0
      ? ""
      : editableChildCount === 1
        ? " Its 1 sub-note you can edit goes with it, along with anything you can edit below that."
        : ` Its ${editableChildCount} sub-notes you can edit go with it, along with anything you can edit below them.`;

  return deleted + " Sub-notes you can't edit are kept and moved up a level.";
}
