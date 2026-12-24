// Two levels, not Entity's three: an Event has no owner column, so a PRIVATE
// tier would have nothing to scope itself to and would behave identically to
// STORYTELLER — a distinction with no enforcement behind it, which is worse
// than no distinction at all (see EventAccess, and the MCP server's create_event
// guidance, which leans on these names meaning exactly what they say).
export enum EventVisibility {
  /** Every campaign member, Players and Observers included. */
  PUBLIC = "PUBLIC",
  /** Owner, Storyteller and Co-Storyteller only. */
  STORYTELLER = "STORYTELLER",
}
