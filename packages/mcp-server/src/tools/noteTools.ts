import { z } from "zod";

import { CREATE_NOTE, UPDATE_NOTE } from "../client/operations";
import { IDEMPOTENT_WRITE, WRITES, writeTool } from "./factories";
import type { ToolDefinition } from "./types";

/**
 * How `[[wiki links]]` in a note body actually resolve.
 *
 * Stated on both note tools because the failure mode is silence: an
 * unresolvable link is *dropped* on save rather than erroring, so a model that
 * guesses the syntax or misspells a name gets a successful write and no link.
 * Kept in step with apps/api's NoteLinkParser/NoteLinkResolver/NoteService:
 * labels are trimmed, links inside code are ignored, matching runs through the
 * author's own view of the campaign, and a resolved bare link is pinned to the
 * target's id on save only where that cannot reveal a hidden record (a PRIVATE
 * note, or a target every member can read).
 */
const WIKI_LINKS =
  "Links are written inline in the body as `[[Label]]`, and they point at entities as readily as at other notes — a note is how an NPC, a location and a session recap get tied together.\n\n" +
  "A bare `[[Label]]` is resolved against this campaign only, and entities win: an entity whose name matches the label exactly (case-sensitive; surrounding spaces inside the brackets are trimmed) is taken first, and only if none matches does it look for a note with that exact title — and then only when exactly one note has it. Matching uses the note author's own view of the campaign, so an entity or note the author cannot see counts as absent: a Player cannot link a Storyteller-only NPC, by name or by id. To name a target outright, write `[[Label|entity:<id>]]` or `[[Label|note:<id>]]`, where Label is still the text the reader sees. An explicit id is kept in the body exactly as written and every reader of the note can see it, so in a SHARED or TARGETED note only write one for a target every member can read (a PUBLIC entity or a SHARED note); for a Storyteller-only target, write a bare `[[Label]]` or keep the note PRIVATE — an id in a player-readable body tells the players that hidden record exists.\n\n" +
  "On save, a bare link that resolved is rewritten in the body to the id form (`[[Marla|entity:<id>]]`) — so it survives a later rename of its target — but only when the note is PRIVATE or the target is one every member can read. A bare link to a hidden target in a SHARED or TARGETED note stays bare (the link itself is still recorded) and goes dead if the target is renamed. Expect the body you read back to contain the pinned ids, and keep them when you edit — they are the link. Text inside `code` spans or fenced code blocks is never treated as a link.\n\n" +
  "A link that resolves to nothing — a misspelt name, an ambiguous note title, a target you cannot see, an id from another campaign — is dropped when the note is saved. The write still succeeds and nothing reports it, so check get_note's linkedEntities and linkedNotes afterwards if the connection mattered. At most 200 links are read from one note, and a label over 200 characters is ignored.\n\n" +
  "Use these for context ('Marla was last seen at [[The Salt Pier]]'). To record a structured relationship between two entities — an alliance, a hierarchy, a bloodline — use link_entities instead; that is what the relationship graph draws.";

/**
 * Note visibility. PRIVATE is the one worth stating carefully: it reads like
 * "only me" and is not — canViewNote grants it to the author plus every
 * Owner/Storyteller/Co-Storyteller, which is exactly what makes it the right
 * home for Storyteller-team prep rather than a personal scratchpad.
 */
const noteVisibility = z
  .enum(["SHARED", "PRIVATE", "TARGETED"])
  .optional()
  .describe(
    "Who can read this note.\n\nSHARED (the default) means every member of the campaign, Players and Observers included. PRIVATE means you and the campaign's Owner/Storyteller/Co-Storyteller — despite the name it is the Storyteller-team note, not a note only you can read, and it is the correct choice for prep, plot and guides. TARGETED means you and the specific users named in recipientIds, which is how a handout reaches one player without the rest of the table seeing it.\n\nThe default is the widest of the three, so pass this explicitly whenever the content is not meant for the whole table.",
  );

export const createNote: ToolDefinition = writeTool({
  name: "create_note",
  title: "Create a note",
  description: `Write a note into a campaign — a session recap, a piece of lore, a handout, a guide for running an NPC. Content is markdown.\n\n${WIKI_LINKS}\n\nNotes default to SHARED, which every Player and Observer in the campaign can read. Anything Storyteller-facing — session prep, the answer to a mystery, how to play a character the party has not seen through, what a clue actually points at — must pass visibility PRIVATE, which limits it to you and the campaign's other Storyteller-tier members. Decide which of the two a note is before writing it; a guide filed as SHARED has already been read by the time anyone notices.`,
  inputSchema: {
    campaignId: z.string(),
    title: z.string(),
    content: z.string().optional().describe("Markdown."),
    parentNoteId: z
      .string()
      .min(1)
      .optional()
      .describe("Nests this note under another."),
    visibility: noteVisibility,
    recipientIds: z
      .array(z.string())
      .optional()
      .describe("User ids, for a TARGETED note. See get_campaign_overview."),
  },
  annotations: WRITES,
  document: CREATE_NOTE,
  responseField: "createNote",
  requirement: "noteAuthor",
});

export const updateNote: ToolDefinition = writeTool({
  name: "update_note",
  title: "Update a note",
  description: `Change an existing note's title, body or visibility. Content replaces the previous body wholesale rather than appending — read the note first if you mean to add to it. Pass an empty string to blank the body outright; omitting it leaves it alone. recipientIds cannot be emptied: a TARGETED note needs at least one recipient, so to un-target a handout change its visibility to SHARED or PRIVATE instead (its recipient list is dropped with it).\n\nThe note's links are re-derived from whatever body you send, so a rewrite that drops a [[link]] deletes that connection and one that adds a label creates it. Sending a summary in place of the full body quietly unlinks everything the original mentioned.\n\n${WIKI_LINKS}\n\nWidening visibility here publishes the existing body to its new audience immediately: moving a PRIVATE prep note to SHARED shows the whole table everything already written in it. Re-read the note and cut what the party has not learned before widening it, rather than after.\n\nRetitling is safe for links other notes saved since id pinning existed — those were rewritten to [[Title|note:<id>]]. An older note still carrying a bare [[Old Title]] matches on the current title and goes dead; backlinks lists the notes pointing here if you want to check.\n\nPass expectedUpdatedAt — the updatedAt get_note returned — on every edit. If someone changed the note after you read it, the save is refused (BAD_USER_INPUT, "This note changed since you opened it…") instead of silently overwriting their edit; re-read the note, re-apply your change to the new body, and retry.`,
  inputSchema: {
    id: z.string(),
    title: z
      .string()
      .min(1)
      .optional()
      .describe("Replaces the whole title. Cannot be emptied."),
    content: z
      .string()
      .optional()
      .describe(
        "Markdown. Replaces the old body. Pass an empty string to blank it.",
      ),
    visibility: noteVisibility,
    recipientIds: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe(
        "The users a TARGETED note reaches. Replaces the whole list, and cannot be emptied — to un-target the note, change visibility to SHARED or PRIVATE instead.",
      ),
    expectedUpdatedAt: z
      .string()
      .min(1)
      .optional()
      .describe(
        "The note's updatedAt exactly as get_note returned it. The save is refused if the note has changed since, so a concurrent edit is never silently overwritten.",
      ),
  },
  annotations: IDEMPOTENT_WRITE,
  document: UPDATE_NOTE,
  responseField: "updateNote",
  requirement: "noteEditor",
  // NoteService gates on `!== undefined`: `content: ""` blanks the body. It
  // used to be scrubbed out of the request, so the call reported success and
  // did nothing. recipientIds is deliberately NOT clearable: an empty list on
  // a TARGETED note is refused by the domain and on any other note changes
  // nothing, so the schema refuses it instead (min(1)) and the description
  // points at changing visibility.
  clearable: ["content"],
});
