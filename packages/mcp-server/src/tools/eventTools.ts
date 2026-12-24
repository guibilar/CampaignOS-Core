import { z } from "zod";

import { TIMELINE_EVENT_CAP } from "../client/paging";
import {
  ATTACH_EVENT_PARTICIPANT,
  CREATE_EVENT,
  DETACH_EVENT_PARTICIPANT,
  MOVE_EVENT,
  UPDATE_EVENT,
} from "../client/operations";
import { CampaignOSError, isArchivedCampaignMessage } from "../client/errors";
import {
  IDEMPOTENT_WRITE,
  WRITES,
  withWriteRequirement,
  writeTool,
} from "./factories";
import { toInput } from "./input";

/**
 * Bounds mirrored from packages/domain's Event, so a model is told them up
 * front; domainConstants.test.ts pins them against the aggregate.
 */
export const MAX_EVENT_TITLE_LENGTH = 255;
export const MAX_EVENT_OCCURRED_AT_LENGTH = 255;
export const MAX_EVENT_DESCRIPTION_LENGTH = 1000;
import { compact } from "./shape";
import type { ToolContext, ToolDefinition } from "./types";

/**
 * A ceiling on participants attached in one call. Client-side: each
 * participant is its own round trip, so this bounds how long a single tool
 * call can run.
 */
const MAX_PARTICIPANTS = 50;

/**
 * The API's own ceiling on an event's whole cast (packages/domain's
 * MAX_EVENT_PARTICIPANTS; domainConstants.test.ts pins it).
 */
export const MAX_EVENT_PARTICIPANTS = 100;

/** How EventService words the cap refusal. */
const PARTICIPANT_CAP_PATTERN = /at most \d+ participants/i;

/**
 * `occurredAt` used to be the sort key, compared with `localeCompare`, which
 * put "Day 2" after "Day 10". This text used to teach models to pad numbers
 * around that. It is now a label and nothing else — `sortOrder` orders the
 * timeline — so the padding advice would be cargo cult, and worse than saying
 * nothing: it would have models contorting a field for an effect it no longer
 * has.
 *
 * What survives is the consistency advice, for a different reason. Matching the
 * campaign's notation no longer affects ordering, but a timeline reading "Day
 * 3", "1247-03-04" and "the night after the festival" in three adjacent rows
 * is still unreadable to the humans it is written for.
 */
const OCCURRED_AT =
  "The in-fiction label for when this happened — 'Day 14, after the festival', 'Winter, 1247'. Free text, stored verbatim, 255 characters, anything non-empty.\n\n" +
  "It does *not* decide where the event sits on the timeline. Position is a separate number the Storyteller controls by dragging, and a new event is appended to the end regardless of what this says. To place one somewhere else, call move_event afterwards. Do not try to encode ordering here by padding numbers or leading with a date — it has no effect.\n\n" +
  "Match the notation the campaign already uses: call list_events first and copy the existing scheme, even one you would not have chosen. This is what the table reads, and three notations in one timeline is unreadable. Only pick a format yourself when the campaign has no events yet.";

/**
 * Events used to have no visibility column at all, and both this constant and
 * list_events said so at length. They have one now — two levels, not the
 * entity scheme's three, because Event has no owner row for a PRIVATE tier to
 * mean anything against.
 *
 * The default is still the exposed one, so the warning survives; what changed
 * is that there is now something to do about it besides writing the secret
 * somewhere else entirely. Stated on the writer because that is where it stops
 * a mistake rather than merely describing one.
 */
const EVENT_AUDIENCE =
  "Events default to PUBLIC, which every member of the campaign — Players and Observers included — can read in full. Pass visibility STORYTELLER for anything the table has not lived through.\n\n" +
  "Prefer the public event plus a PRIVATE note over one hidden event whenever the moment has a surface the party did see: the event records what happened in front of them, the note records what it meant. Reach for STORYTELLER when the whole occurrence is unknown to them — a rival's move offscreen, a betrayal not yet discovered.";

/**
 * Event visibility. Two levels rather than the entity scheme's three, and the
 * difference is worth naming: a model that has read the entity description
 * will look for PRIVATE here and there isn't one, because Event has no owner
 * column for it to scope to. STORYTELLER is the narrow end.
 */
const eventVisibility = z
  .enum(["PUBLIC", "STORYTELLER"])
  .optional()
  .describe(
    "Who can read this event's title and description.\n\nPUBLIC (the default) means every member of the campaign, Players and Observers included — the timeline is the most-read surface a campaign has. STORYTELLER limits it to the Owner/Storyteller/Co-Storyteller, and a Player's timeline simply does not contain it.\n\nThere is no PRIVATE level here, unlike entities and notes; STORYTELLER is as narrow as an event goes. Pass it explicitly whenever the event is not something the party has already lived through.",
  );

interface ParticipantStep {
  entityId: string;
  action: "add" | "remove";
}

interface ParticipantOutcome {
  /** The most recent authoritative event record, if any step returned one. */
  latest?: Record<string, unknown>;
  rejected: Array<{
    entityId: string;
    action: string;
    error: string;
    code?: string;
  }>;
  /**
   * Set when a step failed for a reason that says nothing about its entity —
   * the token, the caller's role, the rate limit — so the remaining steps
   * were not tried and the advice about wrong ids does not apply.
   */
  blocked?: { code: string; hint: string };
  /**
   * Set when an add was refused because the event already has the maximum
   * cast. The remaining adds were not tried — each would fail the same way.
   */
  capReached?: boolean;
}

/** Codes about the caller rather than the participant id. */
const CALLER_ERROR_CODES = new Set([
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "TOO_MANY_REQUESTS",
]);

/**
 * The note a participant step's caller gives when `blocked` is set: the
 * per-id advice ("probably another campaign") would send the model hunting
 * for ids that were never the problem.
 */
/** The note given when the cast cap stopped the adds. */
export const PARTICIPANT_CAP_NOTE = `The event reached the maximum of ${MAX_EVENT_PARTICIPANTS} participants, so the remaining adds in participantsRejected were not attached. Remove someone with removeParticipantIds before adding more.`;

export function blockedParticipantsNote(
  blocked: NonNullable<ParticipantOutcome["blocked"]>,
): string {
  return `The participant changes stopped at the first one because the request itself was refused (${blocked.code}): ${blocked.hint} The ids in participantsRejected were not applied.`;
}

/**
 * Applies participant links one at a time, collecting failures rather than
 * throwing on the first.
 *
 * The API has no way to create or update an event with its cast in the same
 * call — the web form does the same two-step — so this is a loop by necessity.
 * Failures are collected because by the time one happens the event is already
 * saved: reporting the whole call as failed would invite the model to retry and
 * leave a duplicate behind. The last successful response carries the
 * authoritative participant list, so a rejected id is reported as rejected
 * rather than silently missing.
 *
 * Shared between create_event and update_event, which had two copies of this
 * loop and two differently-worded warnings attached to it. The *warning* still
 * differs per tool and belongs to the caller — "do not create it again" and "do
 * not re-send the update" are genuinely different instructions — but the
 * mechanism is one.
 */
export async function applyParticipants(
  eventId: string,
  steps: ParticipantStep[],
  context: ToolContext,
): Promise<ParticipantOutcome> {
  const outcome: ParticipantOutcome = { rejected: [] };

  for (const step of steps) {
    if (outcome.capReached && step.action === "add") {
      outcome.rejected.push({
        entityId: step.entityId,
        action: step.action,
        error: `Not attempted: the event already has the maximum of ${MAX_EVENT_PARTICIPANTS} participants.`,
        code: "BAD_USER_INPUT",
      });
      continue;
    }

    if (outcome.blocked) {
      outcome.rejected.push({
        entityId: step.entityId,
        action: step.action,
        error: "Not attempted: an earlier step was refused.",
        code: outcome.blocked.code,
      });
      continue;
    }

    const document =
      step.action === "add"
        ? ATTACH_EVENT_PARTICIPANT
        : DETACH_EVENT_PARTICIPANT;
    const field =
      step.action === "add" ? "attachParticipant" : "detachParticipant";

    try {
      const data = await context.client.request<
        Record<string, Record<string, unknown>>
      >(document, { eventId, entityId: step.entityId });

      outcome.latest = data[field];
    } catch (error) {
      const code = error instanceof CampaignOSError ? error.code : undefined;

      outcome.rejected.push({
        entityId: step.entityId,
        action: step.action,
        error: error instanceof Error ? error.message : String(error),
        code,
      });

      if (
        error instanceof CampaignOSError &&
        code &&
        (CALLER_ERROR_CODES.has(code) ||
          isArchivedCampaignMessage(error.message))
      ) {
        outcome.blocked = { code, hint: error.hint ?? "" };
      } else if (
        step.action === "add" &&
        error instanceof Error &&
        PARTICIPANT_CAP_PATTERN.test(error.message)
      ) {
        outcome.capReached = true;
      }
    }
  }

  return outcome;
}

export const createEvent: ToolDefinition = withWriteRequirement({
  name: "create_event",
  title: "Add an event to the timeline",
  description: `Record a moment on the campaign's timeline: a battle, a betrayal, an arrival, a death, the night the party finally opened the vault. This is the shared history of the campaign, the thing the Timeline window draws.\n\n${EVENT_AUDIENCE}\n\nA new event is appended to the **end** of the timeline, whatever its occurredAt label says. If it belongs somewhere else — a flashback, a founding, something that happened before the events already recorded — follow this with move_event. Writing several events in one pass is easiest done in the order they should appear.\n\nTie the event to the session it was played in with sessionId (see list_sessions) and it also shows up in that session's recap through get_session. Leave it off for something that happened in the fiction's past — a founding, a war, a murder twenty years before play.`,
  inputSchema: {
    campaignId: z.string(),
    title: z
      .string()
      .max(MAX_EVENT_TITLE_LENGTH)
      .describe("What happened, in a line. Shown as the timeline entry."),
    occurredAt: z
      .string()
      .max(MAX_EVENT_OCCURRED_AT_LENGTH)
      .describe(OCCURRED_AT),
    description: z
      .string()
      .max(MAX_EVENT_DESCRIPTION_LENGTH)
      .optional()
      .describe(
        "What happened in more detail, up to 1000 characters. Reaches the same audience as the title — player-facing unless this event is STORYTELLER.",
      ),
    visibility: eventVisibility,
    sessionId: z
      .string()
      .optional()
      .describe(
        "The session this was played in, from list_sessions. Must belong to the same campaign. Omit for events that predate play.",
      ),
    participantIds: z
      .array(z.string())
      .max(MAX_PARTICIPANTS)
      .optional()
      .describe(
        "Entities involved, by id, from search_entities. They must belong to this campaign. The timeline filters by participant, so naming them is what makes an event findable from a character later. An event holds at most 100 participants in total.\n\nThis list is filtered a second time, per reader and by each entity's own visibility: a participant whose entity is STORYTELLER-visible does not appear for a Player even on a PUBLIC event. So a hidden figure can be named here without the event itself having to be hidden.\n\nThe cast is not frozen at creation — update_event's addParticipantIds and removeParticipantIds change it afterwards — so leave out an id you cannot resolve rather than guessing at one.",
      ),
  },
  annotations: WRITES,
  async handler(args, context) {
    const { participantIds, ...fields } = args as {
      participantIds?: string[];
    } & Record<string, unknown>;

    const created = await context.client.request<{
      createEvent: { id: string } & Record<string, unknown>;
    }>(CREATE_EVENT, { input: toInput(fields) });

    const event = created.createEvent;

    if (!participantIds?.length) {
      return { data: compact(event) };
    }

    const { latest, rejected, blocked, capReached } = await applyParticipants(
      event.id,
      participantIds.map((entityId) => ({ entityId, action: "add" as const })),
      context,
    );

    return {
      data: compact({
        ...event,
        ...latest,
        // `action` is dropped here where update_event keeps it: every step in
        // this call is an add, so the field would say the same thing on every
        // row and tell the model nothing.
        participantsRejected: rejected.length
          ? rejected.map((entry) => ({
              entityId: entry.entityId,
              error: entry.error,
              code: entry.code,
            }))
          : undefined,
        note: blocked
          ? `The event itself was created and is on the timeline — do NOT call create_event again, that would leave a duplicate. ${blockedParticipantsNote(blocked)}`
          : capReached
            ? `The event itself was created and is on the timeline — do NOT call create_event again, that would leave a duplicate. ${PARTICIPANT_CAP_NOTE}`
            : rejected.length
              ? "The event itself was created and is on the timeline — do NOT call create_event again, that would leave a duplicate. The ids in participantsRejected were not attached, most likely because they name an entity in another campaign or no entity at all. Find the right ids with search_entities and attach them with update_event's addParticipantIds; if you cannot, say which ones were missed rather than leaving it unsaid."
              : undefined,
      }),
    };
  },
});

/**
 * The two update_event fields an explicit `null` means something on.
 *
 * The other fields are not on this list because the API rejects a null for
 * them outright — normalizeOptionalOccurredAt and its visibility twin raise
 * ValidationError rather than unsetting, there being no unset state to reach.
 */
const CLEARABLE_EVENT_FIELDS = ["description", "sessionId"] as const;

export const updateEvent: ToolDefinition = withWriteRequirement({
  name: "update_event",
  title: "Update a timeline event",
  description:
    "Change a recorded event: fix a title, expand a thin description, correct its in-fiction date, hide it from the table, tie it to a session, or change who was there. Only the fields you pass are touched.\n\n" +
    "What this cannot do is move it. An event's place on the timeline is a separate number that occurredAt does not feed — rewriting the label to 'Day 3' does not walk the event backwards past Day 4. Use move_event for that.\n\n" +
    "Widening visibility publishes the event as it stands: a STORYTELLER event flipped to PUBLIC shows the whole table the title and description already written on it. Re-read them and cut what the party has not learned *before* widening, not after.\n\n" +
    "Pass `null` — not an empty string — to clear the description or unlink the session. Omitting a field leaves it alone.",
  inputSchema: {
    id: z.string().describe("The event to change, from list_events."),
    title: z
      .string()
      .min(1)
      .max(MAX_EVENT_TITLE_LENGTH)
      .optional()
      .describe("Replaces the whole title. Cannot be emptied."),
    occurredAt: z
      .string()
      .min(1)
      .max(MAX_EVENT_OCCURRED_AT_LENGTH)
      .optional()
      .describe(`Replaces the in-fiction label. ${OCCURRED_AT}`),
    description: z
      .string()
      .max(MAX_EVENT_DESCRIPTION_LENGTH)
      .nullable()
      .optional()
      .describe(
        "Replaces the previous description wholesale rather than appending — read the event first if you mean to add to it. Pass null to clear it. Reaches the same audience as the title.",
      ),
    visibility: eventVisibility,
    sessionId: z
      .string()
      .nullable()
      .optional()
      .describe(
        "The session this was played in, from list_sessions, which also makes it part of that session's recap through get_session. Must belong to the same campaign. Pass null to unlink it — for an event that turned out to predate play.",
      ),
    addParticipantIds: z
      .array(z.string())
      .max(MAX_PARTICIPANTS)
      .optional()
      .describe(
        "Entities to add to the cast, by id, from search_entities. They must belong to this campaign. Adding one that is already a participant is a no-op, not an error.",
      ),
    removeParticipantIds: z
      .array(z.string())
      .max(MAX_PARTICIPANTS)
      .optional()
      .describe(
        "Entities to take off the cast, by id. Removing one that was never on the event succeeds silently — the API deletes a link rather than looking one up — so this cannot be used to test whether an entity was involved. Read `participants` in the result to see who is actually on it now.",
      ),
  },
  // Idempotent in both halves: updateEvent sets fields to what was sent, and
  // the participant links are an upsert and a delete-by-key. Running the same
  // call twice leaves the event exactly as the first one left it.
  annotations: IDEMPOTENT_WRITE,
  async handler(args, context) {
    const { addParticipantIds, removeParticipantIds, ...fields } = args as {
      addParticipantIds?: string[];
      removeParticipantIds?: string[];
    } & Record<string, unknown>;

    const adds = addParticipantIds ?? [];
    const removes = removeParticipantIds ?? [];

    // Refused rather than resolved in some order, because there is no order
    // that is obviously what was meant — and a model that has named the same
    // entity twice has made a mistake worth hearing about, not one worth
    // silently picking a winner for. Same shape as advance_counter's by/to.
    const contradictory = adds.filter((id) => removes.includes(id));

    if (contradictory.length) {
      throw new Error(
        `These ids are in both addParticipantIds and removeParticipantIds, which cannot both be honoured: ${contradictory.join(", ")}. Pick one list for each entity.`,
      );
    }

    const input = toInput(fields, { clearable: CLEARABLE_EVENT_FIELDS });
    const changesFields = Object.keys(input).some((key) => key !== "id");

    if (!changesFields && !adds.length && !removes.length) {
      throw new Error(
        "Nothing to change — update_event was called with an id and no other field. Pass at least one of title, occurredAt, description, visibility, sessionId, addParticipantIds or removeParticipantIds.",
      );
    }

    // A participant-only edit skips the mutation entirely rather than sending
    // an input of nothing but an id: that is a write with no change, and it
    // would still bump updatedAt.
    let latest: Record<string, unknown> | undefined;

    if (changesFields) {
      const updated = await context.client.request<{
        updateEvent: Record<string, unknown>;
      }>(UPDATE_EVENT, { input });

      latest = updated.updateEvent;
    }

    // Removals first, so swapping one entity for another cannot momentarily
    // exceed anything and reads in the order it was meant.
    const applied = await applyParticipants(
      args.id as string,
      [
        ...removes.map((entityId) => ({
          entityId,
          action: "remove" as const,
        })),
        ...adds.map((entityId) => ({ entityId, action: "add" as const })),
      ],
      context,
    );

    return {
      data: compact({
        // Seeded so the payload still names the event it was about in the one
        // case where nothing returned a record: a participant-only call whose
        // every step was rejected.
        id: args.id,
        ...latest,
        ...applied.latest,
        participantsRejected: applied.rejected.length
          ? applied.rejected
          : undefined,
        note: applied.blocked
          ? `Any field changes in this call were saved before the participants were applied, so do not re-send them. ${blockedParticipantsNote(applied.blocked)}`
          : applied.capReached
            ? `Everything else in this call landed, so do not re-send the whole update. ${PARTICIPANT_CAP_NOTE}`
            : applied.rejected.length
              ? "Everything else in this call landed — the field changes are saved and the other participants were applied, so do not re-send the whole update. Only the ids in participantsRejected were not: an add most likely names an entity in another campaign or no entity at all. Resolve them with search_entities and call update_event again with just those ids."
              : undefined,
      }),
    };
  },
});

export const moveEvent: ToolDefinition = writeTool({
  name: "move_event",
  title: "Move an event on the timeline",
  description:
    "Place an event somewhere else on its campaign's timeline. This is the only way to reorder one: create_event always appends to the end, and occurredAt is a label that no longer affects position.\n\n" +
    "The move is anchored to another event rather than to a number — pass the id of the event this one should come *after*. Omit afterEventId entirely to move it to the very start of the timeline. Both ids come from list_events, whose results are already in timeline order.\n\n" +
    "Everything between the old and new position shifts to make room, so the other events' sortOrder values change too; call list_events again if you need the new picture. Moving an event to where it already is does nothing and is not an error.\n\n" +
    `list_events returns at most ${TIMELINE_EVENT_CAP} events. If it says its list may be incomplete, the newest events — including one create_event just appended — are past that cap and cannot be read back from it, so anchor a move to an event you can see.`,
  inputSchema: {
    eventId: z.string().describe("The event to move, from list_events."),
    // min(1): toInput drops an empty string, so `afterEventId: ""` used to
    // arrive as "omitted" and move the event to the very start of the
    // timeline instead of failing.
    afterEventId: z
      .string()
      .min(1)
      .optional()
      .describe(
        "The event it should follow, from list_events and in the same campaign. Omit the field (do not pass an empty string) to move it to the very start of the timeline.",
      ),
  },
  // Idempotent: running the same move twice leaves the timeline in the same
  // state the first one produced.
  annotations: IDEMPOTENT_WRITE,
  document: MOVE_EVENT,
  responseField: "moveEvent",
  // moveEvent takes two bare ids rather than an input object.
  bareVariables: true,
});
