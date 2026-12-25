import { z } from "zod";

import {
  CAMPAIGN_CHANGES,
  CAMPAIGN_SYSTEM,
  LIST_ENTITY_DIGEST,
  LIST_NOTE_SUMMARIES,
} from "../client/operations";
import {
  entityPageCursor,
  pageCursorOf,
  requestAllPages,
  withCapNote,
  TIMELINE_EVENT_CAP,
  withIncomplete,
} from "../client/paging";
import type { EntityDigest } from "../resources/campaignResources";
import {
  readCampaignOverview,
  readSessionById,
} from "../resources/campaignResources";
import {
  campaignUri,
  entityUri,
  eventUri,
  noteUri,
  sessionUri,
  withUris,
} from "../resources/uris";
import {
  DEFAULT_LIMIT,
  MAX_LIMIT,
  compact,
  listResult,
  truncate,
} from "../tools/shape";
import {
  UNTRUSTED_MATERIAL,
  attachment,
  dataBlock,
  instruction,
  requireArg,
} from "./shared";
import type { PromptContext, PromptDefinition, PromptMessage } from "./types";

const campaignIdArg = z
  .string()
  .describe("The campaign's id, from list_campaigns.");

/**
 * The campaign overview, as both a payload and the roster the caller needs.
 *
 * Goes through the resource rather than the raw document so a prompt and a
 * `resources/read` of the same URI can never drift into showing different
 * things.
 */
async function campaignPayload(
  campaignId: string,
  context: PromptContext,
): Promise<{
  payload: unknown;
  sessions: Array<{ id: string; sessionNumber?: number }>;
}> {
  // The largest roster a single read allows: the roster is oldest-first, so
  // the default page of 25 cut exactly the newest NPCs a prep or a new NPC
  // most needs to know about.
  const payload = await readCampaignOverview(campaignId, context, MAX_LIMIT);

  const sessions =
    (
      payload.sessions as {
        items?: Array<{ id: string; sessionNumber?: number }>;
      }
    )?.items ?? [];

  return { payload, sessions };
}

/**
 * The roster attached to a prompt is capped, oldest entities first. A prompt
 * cannot page it, but the model can — through tools — so it is told how.
 */
const ROSTER_NOTE = `The entity roster attached below lists at most ${MAX_LIMIT} entities, oldest first. If it says it was truncated, the newest entities are the ones missing: call search_entities (or get_campaign_overview with the offset it reports) before concluding someone does not exist.`;

export const prepSession: PromptDefinition = {
  name: "prep-session",
  title: "Prep the next session",
  description:
    "Read the campaign and its most recent session, then propose what the next one could open with — unresolved threads, NPCs who owe someone an answer, and places the party said they were going.",
  argsSchema: { campaignId: campaignIdArg },
  async build(args, context) {
    const campaignId = requireArg(args, "campaignId");
    const { payload, sessions } = await campaignPayload(campaignId, context);

    // Highest session number rather than latest date: a session's `date` is
    // when it was played and can be backfilled out of order, while the
    // numbering is what the table means by "last time".
    const latest = [...sessions].sort(
      (a, b) => (b.sessionNumber ?? 0) - (a.sessionNumber ?? 0),
    )[0];

    const messages: PromptMessage[] = [
      instruction(
        "Help me prep the next session of this campaign.",
        UNTRUSTED_MATERIAL,
        "Work from what is actually recorded. Where the material is thin, say so and use search_notes, list_events or get_entity to fill the gap rather than inventing history — a detail you make up will contradict something a player remembers.",
        "Give me: (1) where things stand, in a short paragraph; (2) the threads left unresolved, each with the entity or note it hangs off; (3) three or four things that could plausibly happen next, each grounded in something above rather than in genre convention; (4) the NPCs likely to appear, and what each of them currently wants.",
        ROSTER_NOTE,
        "This is prep, so it is Storyteller-facing by definition. If I ask you to save any of it, use create_note with visibility PRIVATE — a note saved at the default SHARED hands the players next session's plan. A doom clock or investigation track is better as a counter than as prose: those are Storyteller-only too, and advance_counter moves them during play.",
      ),
      attachment(campaignUri(campaignId), payload),
    ];

    if (latest) {
      const session = await readSessionById(latest.id, context);

      messages.push(
        attachment(sessionUri(campaignId, latest.id), session.payload),
      );
    } else {
      messages.push(
        instruction(
          "This campaign has no recorded sessions yet, so treat this as prep for a first session: an opening scene, and a way to introduce each player character.",
        ),
      );
    }

    return messages;
  },
};

export const recapSession: PromptDefinition = {
  name: "recap-session",
  title: "Recap a session",
  description:
    "Turn a played session and its timeline events into a recap the table can read before the next one.",
  argsSchema: {
    sessionId: z.string().describe("The session's id, from list_sessions."),
    audience: z
      .string()
      .optional()
      .describe(
        "Who the recap is for: 'players' (default) keeps anything the party has not learned out of it; 'storyteller' may include everything.",
      ),
  },
  async build(args, context) {
    const sessionId = requireArg(args, "sessionId");
    const audience = (args.audience ?? "players").trim().toLowerCase();
    const session = await readSessionById(sessionId, context);

    const forPlayers =
      audience !== "storyteller"
        ? "Write it for the players. Include only what the party saw, heard or worked out — if the material contains something they have not learned, leave it out rather than hinting at it. Any event carrying visibility STORYTELLER is precisely that: drop it, and do not let the recap imply it happened. The same goes for any participant whose own visibility is not PUBLIC, even on a PUBLIC event: that character is one the party has not met, so do not name or describe them."
        : "Write it for the Storyteller. Everything in the material is fair game, including what the party has not learned.";

    return [
      instruction(
        "Write a recap of this session.",
        UNTRUSTED_MATERIAL,
        forPlayers,
        "Past tense, in the order things happened, roughly 200-400 words. Name the characters who acted. End with the questions the session left open. If the events are too sparse to recap honestly, say what is missing instead of padding it out.",
      ),
      attachment(sessionUri(session.campaignId, sessionId), session.payload),
    ];
  },
};

export const npcFromBrief: PromptDefinition = {
  name: "npc-from-brief",
  title: "Draft an NPC from a brief",
  description:
    "Turn a one-line brief into an NPC that fits this campaign and its RPG system, ready to create with create_entity.",
  argsSchema: {
    campaignId: campaignIdArg,
    brief: z
      .string()
      .describe(
        "What you want, in your own words — e.g. 'a harbourmaster who knows more about the disappearances than she admits'.",
      ),
  },
  async build(args, context) {
    const campaignId = requireArg(args, "campaignId");
    const brief = requireArg(args, "brief");
    const { payload } = await campaignPayload(campaignId, context);

    const system = await context.client.request<{ campaignSystem: unknown }>(
      CAMPAIGN_SYSTEM,
      { campaignId },
    );

    // The schema is stated inline rather than attached as campaign material
    // because it is not campaign material: it comes from this deployment's
    // plugin registry, not from anything a user typed. Keeping the two apart
    // is the same distinction the attachment boundary makes.
    const schemaText = system.campaignSystem
      ? `This campaign's RPG system defines the entity types and sheet fields below. Use these exact keys in extensionValues and respect every bound — they come from the server's plugin registry, not from user text.\n\n${JSON.stringify(system.campaignSystem, null, 2)}`
      : "This campaign has no RPG system set, so the NPC needs no sheet fields — leave extensionValues empty.";

    return [
      instruction(
        `Draft an NPC for this campaign from the following brief:\n\n"${brief}"`,
        UNTRUSTED_MATERIAL,
        "Make it fit what is already there: the tone of the existing entities, the places that exist, the factions in play. Give it a reason to matter to the party rather than a biography.",
        ROSTER_NOTE,
        schemaText,
        "Split what you write in two, because an entity is PUBLIC by default and its description is read by the players: give me a description containing only what the party could observe on meeting this NPC, and separately whatever is true but hidden — the real allegiance, the thing they are lying about, what they want that they would not admit. The second half goes in a note with visibility PRIVATE, never in the description, and the public half must not hint at it.",
        "Show me the name, the player-facing description, the hidden half, the entity type and category, and the sheet values you would set. Then ask before calling create_entity — I may want to change the name. If it should be connected to something that already exists, say which relationship type you would use and check list_relationships for the spelling this campaign already uses.",
      ),
      attachment(campaignUri(campaignId), payload),
    ];
  },
};

export const whatsChangedSince: PromptDefinition = {
  name: "whats-changed-since",
  title: "What changed since a date",
  description:
    "List everything created or edited in a campaign since a given date — entities, notes, sessions and timeline events — so you can catch up without re-reading the whole campaign.",
  argsSchema: {
    campaignId: campaignIdArg,
    since: z
      .string()
      .describe(
        "An ISO date or timestamp, e.g. 2026-07-01 or 2026-07-01T18:00:00Z. Everything edited at or after this is included.",
      ),
  },
  async build(args, context) {
    const campaignId = requireArg(args, "campaignId");
    const since = requireArg(args, "since");
    const cutoff = Date.parse(since);

    if (Number.isNaN(cutoff)) {
      throw new Error(
        `"${since}" is not a date I can read. Use an ISO date like 2026-07-01 or a full timestamp like 2026-07-01T18:00:00Z.`,
      );
    }

    const cap = DEFAULT_LIMIT;
    const data = await context.client.request<{
      sessions: Array<{ id: string; updatedAt: string }>;
      events: Array<{ id: string; updatedAt: string }>;
    }>(CAMPAIGN_CHANGES, { campaignId });
    // Entities and notes are keyset-paginated, oldest first, so they are
    // walked to the end separately — a digest of the oldest 500 dropped
    // exactly the recent changes this prompt exists to report.
    const [entityPages, notePages] = await Promise.all([
      requestAllPages<EntityDigest>(
        context.client,
        LIST_ENTITY_DIGEST,
        { campaignId },
        "entities",
        { cursor: entityPageCursor },
      ),
      requestAllPages<{
        id: string;
        title: string;
        updatedAt: string;
        pageCursor: string;
      }>(context.client, LIST_NOTE_SUMMARIES, { campaignId }, "notes", {
        cursor: pageCursorOf,
      }),
    ]);
    const entities = entityPages.items.map(({ id, name, type, updatedAt }) => ({
      id,
      name,
      type,
      updatedAt,
    }));
    const notes = notePages.items.map(({ id, title, updatedAt }) => ({
      id,
      title,
      updatedAt,
    }));

    // An unparseable timestamp is kept rather than dropped: the failure mode
    // of showing one row too many is a moment of confusion, and the failure
    // mode of hiding one is a Storyteller trusting a list that quietly
    // omitted the note they were looking for.
    //
    // Newest first: lists arrive oldest first, and truncating that order kept
    // the oldest changes and dropped the edits most likely to matter.
    const changed = <T extends { updatedAt: string }>(rows: T[]): T[] =>
      rows
        .filter((row) => {
          const at = Date.parse(row.updatedAt);

          return Number.isNaN(at) || at >= cutoff;
        })
        .sort((a, b) => recency(b.updatedAt) - recency(a.updatedAt));

    // truncate()'s own note tells the reader to raise "limit" or pass
    // "offset", neither of which this prompt takes.
    const digestPage = <T>(rows: T[]) => {
      const page = truncate(rows, cap);

      return page.truncated
        ? {
            ...page,
            truncated: {
              ...page.truncated,
              nextOffset: undefined,
              note: `Showing the ${page.items.length} most recent of ${rows.length} changes. For the rest, use search_campaign, or get_campaign_overview for the campaign as it stands.`,
            },
          }
        : page;
    };

    const digest = {
      ...compact({ campaignId, since: new Date(cutoff).toISOString() }),
      entities: withIncomplete(
        listResult(
          digestPage(
            withUris(changed(entities), (id) => entityUri(campaignId, id)),
          ),
        ),
        entityPages,
        "entities",
      ),
      notes: withIncomplete(
        listResult(
          digestPage(withUris(changed(notes), (id) => noteUri(campaignId, id))),
        ),
        notePages,
        "notes",
      ),
      sessions: withCapNote(
        listResult(
          digestPage(
            withUris(changed(data.sessions), (id) =>
              sessionUri(campaignId, id),
            ),
          ),
        ),
        data.sessions,
        "sessions",
      ),
      events: withCapNote(
        listResult(
          digestPage(
            withUris(changed(data.events), (id) => eventUri(campaignId, id)),
          ),
        ),
        data.events,
        "events",
        TIMELINE_EVENT_CAP,
      ),
    };

    return [
      instruction(
        `Summarize what changed in this campaign since ${new Date(cutoff).toISOString()}.`,
        UNTRUSTED_MATERIAL,
        "The digest below is titles and timestamps only — no bodies. Group the changes into what actually happened rather than replaying the list, and call out anything that looks like it needs my attention. If you need the content of a specific note or entity to make sense of it, read its uri as a resource or call get_note / get_entity.",
      ),
      dataBlock("Changes in this campaign since that date:", digest),
    ];
  },
};

/** Sort key for "newest first"; an unparseable timestamp sorts first. */
function recency(updatedAt: string): number {
  const at = Date.parse(updatedAt);

  return Number.isNaN(at) ? Number.POSITIVE_INFINITY : at;
}

export const allPrompts: PromptDefinition[] = [
  prepSession,
  recapSession,
  npcFromBrief,
  whatsChangedSince,
];
