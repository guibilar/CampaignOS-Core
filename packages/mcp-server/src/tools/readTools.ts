import { z } from "zod";

import {
  CAMPAIGN_SYSTEM,
  LIST_COUNTERS,
  LIST_EVENTS,
  LIST_NOTES,
  LIST_NOTE_SUMMARIES,
  LIST_RELATIONSHIPS,
  LIST_SESSIONS,
  LIST_TAGS,
  SEARCH_CAMPAIGN,
  SEARCH_ENTITIES,
} from "../client/operations";
import {
  API_PAGE_SIZE,
  MAX_API_PAGES,
  entityPageCursor,
  pageCursorOf,
  requestAllPages,
  withoutPageCursor,
  withCapNote,
  TIMELINE_EVENT_CAP,
  withIncomplete,
} from "../client/paging";
import {
  MAX_INLINE_IMAGE_BYTES,
  readImageBack,
  type InlineImage,
} from "../images/readBack";
import {
  readCampaignLists,
  readCampaignOverview,
  readEntityById,
  readNoteById,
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
import { link } from "./results";
import {
  clampLimit,
  clampOffset,
  compact,
  listResult,
  matchesQuery,
  snippet,
  truncate,
} from "./shape";
import type { ToolContext, ToolDefinition } from "./types";

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const campaignId = z
  .string()
  .describe("The campaign's id, from list_campaigns.");

const limit = z
  .number()
  .int()
  .min(1)
  .max(100)
  .optional()
  .describe("Maximum results to return. Defaults to 25, capped at 100.");

const offset = z
  .number()
  .int()
  .min(0)
  .optional()
  .describe(
    "How many results to skip before this page. Defaults to 0. When a result is truncated it reports the `nextOffset` to pass here — that is the only way to reach records past the limit.",
  );

/** The paging arguments every list tool takes, spelled once. */
const paging = { limit, offset };

function pageOf(args: Record<string, unknown>): {
  cap: number;
  from: number;
} {
  return {
    cap: clampLimit(args.limit as number | undefined),
    from: clampOffset(args.offset as number | undefined),
  };
}

/**
 * The most images one read tool call inlines, and the most bytes they may
 * total. Each image is already capped at MAX_INLINE_IMAGE_BYTES, but a note
 * with forty attachments used to inline all forty — tens of megabytes of
 * base64 in one result, which a host either rejects outright or spends the
 * whole context window on.
 */
export const MAX_INLINE_IMAGES_PER_CALL = 5;
export const MAX_INLINE_IMAGE_TOTAL_BYTES = 4 * 1024 * 1024;

/**
 * Collects any images a read tool was asked to inline, and folds a note
 * about the ones it could not into the JSON payload rather than dropping
 * them silently. Past the per-call count or byte budget the rest are listed
 * by path rather than fetched.
 */
async function collectImages(
  paths: Array<string | null | undefined>,
  context: ToolContext,
): Promise<{ images: InlineImage[]; notes: string[] }> {
  const images: InlineImage[] = [];
  const notes: string[] = [];
  const skipped: string[] = [];
  let spent = 0;

  for (const path of paths) {
    if (!path) {
      continue;
    }

    const remaining = MAX_INLINE_IMAGE_TOTAL_BYTES - spent;

    if (
      images.length >= MAX_INLINE_IMAGES_PER_CALL ||
      remaining <= 0 ||
      skipped.length > 0
    ) {
      skipped.push(path);
      continue;
    }

    const limit = Math.min(MAX_INLINE_IMAGE_BYTES, remaining);
    const result = await readImageBack(context.client, path, limit);

    if (result.kind === "inline") {
      images.push(result.content);
      // base64 is what lands in the result; budget the decoded size, which
      // is what the per-image cap measures too.
      spent += Math.floor((result.content.data.length * 3) / 4);
    } else if (result.kind === "too-large" && limit < MAX_INLINE_IMAGE_BYTES) {
      // Would have fit on its own; it is this call's budget that ran out.
      skipped.push(path);
    } else {
      notes.push(result.note);
    }
  }

  if (skipped.length > 0) {
    notes.push(
      `Not included inline — one call shows at most ${MAX_INLINE_IMAGES_PER_CALL} images and ${MAX_INLINE_IMAGE_TOTAL_BYTES / 1024 / 1024}MB: ${skipped.join(", ")}.`,
    );
  }

  return { images, notes };
}

export const listCampaigns: ToolDefinition = {
  name: "list_campaigns",
  title: "List campaigns",
  description:
    "Every campaign and scenario workspace the token's owner belongs to (archived campaigns are not listed; `kind` tells a live CAMPAIGN from a SCENARIO prep workspace). Start here — most other tools need a campaign id. A campaign-restricted token sees only the campaigns it is scoped to.",
  inputSchema: paging,
  annotations: READ_ONLY,
  async handler(args, context) {
    const { cap, from } = pageOf(args);
    const { campaigns, longestSource } = await readCampaignLists(context);

    // Capped like every other list. It was the one tool that returned an
    // unbounded payload with no way to narrow it — and it is the tool the
    // server instructions send a model to first.
    return {
      data: withCapNote(
        listResult(truncate(withUris(campaigns, campaignUri), cap, from)),
        longestSource,
        "campaigns",
      ),
    };
  },
};

export const getCampaignOverview: ToolDefinition = {
  name: "get_campaign_overview",
  title: "Get campaign overview",
  description:
    "One call for a campaign's shape: its details and members, plus a roster of its entities, sessions and tags. Use this to orient before drilling into a specific entity or note.\n\n`limit` and `offset` page the entity roster only; sessions and tags always come back whole.",
  inputSchema: { campaignId, ...paging },
  annotations: READ_ONLY,
  async handler(args, context) {
    const { cap, from } = pageOf(args);
    const id = args.campaignId as string;
    const payload = await readCampaignOverview(id, context, cap, from);
    const campaign = payload.campaign as { name?: string } | undefined;

    return {
      data: payload,
      links: [
        link(
          campaignUri(id),
          campaign?.name ?? "Campaign",
          "This campaign's overview, re-readable as a resource.",
        ),
      ],
    };
  },
};

export const getSystemSchema: ToolDefinition = {
  name: "get_system_schema",
  title: "Get the campaign's system schema",
  description:
    "The RPG system backing a campaign: the character-sheet fields it defines, and the relationship vocabulary it declares. Call this BEFORE create_entity or update_entity on a plugin-backed type — it is the only way to learn which keys extensionValues accepts and what each one's bounds are — and before link_entities, for the relationship types the system spells a particular way. Returns null for a campaign with no system, which means entities there have no sheet fields and no suggested relationship vocabulary.",
  inputSchema: { campaignId },
  annotations: READ_ONLY,
  async handler(args, context) {
    const data = await context.client.request<{ campaignSystem: unknown }>(
      CAMPAIGN_SYSTEM,
      { campaignId: args.campaignId },
    );

    return {
      data: {
        campaignId: args.campaignId,
        system: data.campaignSystem ?? null,
        ...(data.campaignSystem
          ? {}
          : {
              note: "This campaign has no RPG system set, so its entities have no plugin sheet fields.",
            }),
      },
    };
  },
};

export const searchEntities: ToolDefinition = {
  name: "search_entities",
  title: "Search entities",
  description:
    "Find characters, locations, organizations, items and other entities in a campaign. Filters are combined with AND. This matches names and tags; for a phrase that might appear in a description, or anywhere else in the campaign, use search_campaign instead.\n\nResults depend on the token owner's role. Players and Observers see only PUBLIC entities, plus their own player character whatever its visibility — a Storyteller-only NPC simply will not appear. A Storyteller-tier token sees everything, so read each result's `visibility` before repeating it into anything the table will see: a STORYTELLER or PRIVATE entity is one the party has not met.",
  inputSchema: {
    campaignId,
    nameContains: z
      .string()
      .optional()
      .describe("Case-insensitive substring of the entity's name."),
    type: z
      .string()
      .optional()
      .describe(
        "Exact plugin entity type, e.g. 'Lantern Wayfarer'. See get_system_schema for the types this campaign's system defines.",
      ),
    category: z
      .enum(["CHARACTER", "LOCATION", "ORGANIZATION", "ITEM", "OTHER"])
      .optional(),
    isPlayerCharacter: z.boolean().optional(),
    tagIds: z
      .array(z.string())
      .optional()
      .describe("Entities carrying any of these tags. See list_tags."),
    ...paging,
  },
  annotations: READ_ONLY,
  async handler(args, context) {
    const { cap, from } = pageOf(args);
    const filter = compact({
      nameContains: args.nameContains,
      type: args.type,
      category: args.category,
      isPlayerCharacter: args.isPlayerCharacter,
      tagIds: args.tagIds,
    });

    const id = args.campaignId as string;
    const entities = await requestAllPages<{ id: string; pageCursor: string }>(
      context.client,
      SEARCH_ENTITIES,
      { campaignId: id, filter },
      "entities",
      { cursor: entityPageCursor },
    );
    // The cursor is paging plumbing, not something a reader needs.
    const rows = entities.items.map((item) => {
      const row: Partial<typeof item> = { ...item };
      delete row.pageCursor;
      return row as Omit<typeof item, "pageCursor">;
    });

    return {
      data: withIncomplete(
        listResult(
          truncate(
            withUris(rows, (each) => entityUri(id, each)),
            cap,
            from,
          ),
        ),
        entities,
        "entities",
      ),
    };
  },
};

export const getEntity: ToolDefinition = {
  name: "get_entity",
  title: "Get an entity",
  description:
    "Full detail for one entity, including its plugin sheet values (extensionValues), tags, the relationships it takes part in, and its backlinks.\n\nThe two kinds of connection are separate and both worth reading: `relationships` are structured entity-to-entity edges drawn in the relationship graph (see link_entities), while `backlinks` are the notes that mention this entity through a [[wiki link]] — where the prose about it actually lives. Backlinks are filtered to notes your token may see. Read them before renaming: those links match on the current name and break when it changes.\n\nSet includeImages to look at its portrait rather than just receive the path.",
  inputSchema: {
    id: z.string().describe("The entity's id, from search_entities."),
    includeImages: z
      .boolean()
      .optional()
      .describe(
        "Attach the entity's portrait as an image you can actually see. Off by default because images are expensive in context.",
      ),
  },
  annotations: READ_ONLY,
  async handler(args, context) {
    const { campaignId: owner, entity } = await readEntityById(
      args.id as string,
      context,
    );

    const uri = entityUri(owner, args.id as string);
    const links = [link(uri, (entity.name as string) ?? "Entity")];

    // Edges are queried by campaign rather than hanging off Entity, so this
    // is a second round trip — hidden inside one tool call rather than made
    // the model's problem.
    const edges = await requestAllPages<{ id: string; pageCursor: string }>(
      context.client,
      LIST_RELATIONSHIPS,
      { campaignId: owner, entityId: args.id },
      "relationships",
      { cursor: pageCursorOf },
    );

    // compact() would strip an empty relationships array, and on a detail
    // tool that reads as "not fetched" rather than "none" — so it is put
    // back explicitly after compaction. Absence is a fine default for
    // incidental fields; it is not for one the caller asked for by name.
    // The walk's own incomplete flag rides along too: dropping it made a
    // truncated list of edges read as all of them.
    const withEdges = (payload: Record<string, unknown>) =>
      withIncomplete(
        {
          ...compact(payload),
          relationships: withoutPageCursor(edges.items),
        },
        edges,
        "relationships",
      );

    const payload: Record<string, unknown> = { uri, ...entity };

    if (!args.includeImages) {
      return { data: withEdges(payload), links };
    }

    const { images, notes } = await collectImages(
      [entity.image as string | null],
      context,
    );

    if (notes.length > 0) {
      payload.imageNotes = notes;
    }

    return { data: withEdges(payload), images, links };
  },
};

export const listRelationships: ToolDefinition = {
  name: "list_relationships",
  title: "List relationships",
  description:
    "Relationships in a campaign, optionally narrowed to the ones touching a single entity. Also reports typesInUse — every distinct type already authored in this campaign, computed across all of them even when the list itself is truncated. Match an existing spelling when you add an edge: type is a free string, so 'Ally' and 'ally' become two unrelated types that colour separately in the relationship graph. An edge may point at an entity kept secret from you, in which case that endpoint is redacted rather than the edge being hidden.\n\nFor a Storyteller-tier token, `concealedEndpoint` (SOURCE or TARGET) names the side Players and Observers see blanked, and `recipientIds` lists who a TARGETED edge reaches — check both before describing an edge to the table, or the concealed side is what you will give away.",
  inputSchema: {
    campaignId,
    entityId: z
      .string()
      .optional()
      .describe("Only relationships with this entity at either end."),
    ...paging,
  },
  annotations: READ_ONLY,
  async handler(args, context) {
    const { cap, from } = pageOf(args);
    const relationships = await requestAllPages<{
      id: string;
      type: string;
      pageCursor: string;
    }>(
      context.client,
      LIST_RELATIONSHIPS,
      {
        campaignId: args.campaignId,
        entityId: args.entityId ?? null,
      },
      "relationships",
      { cursor: pageCursorOf },
    );

    // Derived from the full set before truncation: a vocabulary list that only
    // covered the first 25 edges would be actively misleading, since the model
    // would read a type's absence as "not used here" and coin a duplicate.
    const typesInUse = [
      ...new Set(relationships.items.map((edge) => edge.type)),
    ].sort();

    return {
      data: {
        ...withIncomplete(
          listResult(
            truncate(withoutPageCursor(relationships.items), cap, from),
          ),
          relationships,
          "relationships",
        ),
        typesInUse,
      },
    };
  },
};

/** Notes per call when bodies are fetched: 50 × 100k characters at most. */
const NOTE_BODY_PAGE_SIZE = 50;

/** Characters of note body one search_notes call will read before stopping. */
const NOTE_BODY_CHAR_BUDGET = 20_000_000;

export const searchNotes: ToolDefinition = {
  name: "search_notes",
  title: "Search notes",
  description:
    "Notes in a campaign, optionally filtered by a text query across title and body. Note that the filtering happens in this server, not the database, so a very large campaign may be truncated before the query is applied. Narrow by campaign first, or use search_campaign, which runs the query in the database and cannot be truncated that way.\n\nResults carry a `snippet` of the text around the match rather than the whole body; call get_note for a note you actually want to read. A search with no query does not fetch bodies at all.\n\nWhat comes back depends on the token owner's role. A Storyteller-tier member (Owner/Storyteller/Co-Storyteller) sees SHARED notes, every PRIVATE note in the campaign including other people's, and handouts targeted at them — so results here routinely contain material the players have not seen. A Player sees SHARED notes, their own, and handouts addressed to them. Check a note's `visibility` before quoting it back into anything player-facing.",
  inputSchema: {
    campaignId,
    query: z
      .string()
      .optional()
      .describe("Case-insensitive substring of the note's title or content."),
    ...paging,
  },
  annotations: READ_ONLY,
  async handler(args, context) {
    const { cap, from } = pageOf(args);
    const id = args.campaignId as string;
    const query = args.query as string | undefined;

    // Bodies come over the wire only when there is something to match them
    // against. An unfiltered listing used to pull every note's full text to
    // return a list of titles.
    //
    // When bodies do come over, the walk is bounded by how much text it has
    // read, not just by row count: a note runs to 100k characters, so 20
    // pages of 500 could pull about a gigabyte into whichever process serves
    // this — in hosted mode, the API itself. Smaller pages keep any one
    // response to a few megabytes.
    const notes = await requestAllPages<{
      id: string;
      title: string;
      content?: string;
      pageCursor: string;
    }>(
      context.client,
      query ? LIST_NOTES : LIST_NOTE_SUMMARIES,
      { campaignId: id },
      "notes",
      query
        ? {
            cursor: pageCursorOf,
            pageSize: NOTE_BODY_PAGE_SIZE,
            // The same 10,000-note reach as an unbounded walk, in smaller
            // steps; the text budget is what actually ends a heavy one.
            maxPages: (API_PAGE_SIZE * MAX_API_PAGES) / NOTE_BODY_PAGE_SIZE,
            budget: {
              max: NOTE_BODY_CHAR_BUDGET,
              measure: (note) => note.content?.length ?? 0,
            },
          }
        : { cursor: pageCursorOf },
    );

    const matched = withoutPageCursor(notes.items)
      .filter((note) => matchesQuery(query, note.title, note.content))
      .map(({ content, ...note }) => ({
        ...note,
        snippet: snippet(content, query),
      }));

    const result = withIncomplete(
      listResult(
        truncate(
          withUris(matched, (each) => noteUri(id, each)),
          cap,
          from,
        ),
      ),
      notes,
      "notes",
    );

    return {
      // A walk cut short by the text budget, not the page count, says so in
      // its own words: the generic note would claim 10,000 notes were read.
      data:
        query && notes.incomplete
          ? {
              ...result,
              incomplete: `Stopped after reading the text of ${notes.items.length} notes, so later notes were not searched. Use search_campaign with types ["NOTE"], which runs the query in the database over every note.`,
            }
          : result,
    };
  },
};

export const getNote: ToolDefinition = {
  name: "get_note",
  title: "Get a note",
  description:
    "One note in full, with its attachments and its links. Set includeImages to look at any image attachments rather than just receive their paths — up to 5 images and 4MB per call; any beyond that are listed by path in imageNotes.\n\nThree link fields come back. `linkedEntities` and `linkedNotes` are the [[wiki links]] in this note's body that actually resolved — a label that matched nothing was dropped on save, so comparing them against the body is the only way to spot a broken link. `backlinks` is the reverse: the notes pointing at this one. All three are filtered to what your token may see, so they are never a way around a note's visibility.",
  inputSchema: {
    id: z.string().describe("The note's id, from search_notes."),
    includeImages: z
      .boolean()
      .optional()
      .describe("Attach image attachments as images you can actually see."),
  },
  annotations: READ_ONLY,
  async handler(args, context) {
    const { campaignId: owner, note } = await readNoteById(
      args.id as string,
      context,
    );

    const uri = noteUri(owner, args.id as string);
    const links = [link(uri, (note.title as string) ?? "Note")];

    if (!args.includeImages) {
      return { data: compact({ uri, ...note }), links };
    }

    const attachments =
      (note.attachments as Array<{ url: string; mimeType: string }>) ?? [];

    const { images, notes } = await collectImages(
      attachments
        .filter((attachment) => attachment.mimeType.startsWith("image/"))
        .map((attachment) => attachment.url),
      context,
    );

    const payload: Record<string, unknown> = { uri, ...note };

    if (notes.length > 0) {
      payload.imageNotes = notes;
    }

    return { data: compact(payload), images, links };
  },
};

export const listSessions: ToolDefinition = {
  name: "list_sessions",
  title: "List sessions",
  description:
    "Play sessions in a campaign, in session-number order — oldest first, so the most recent session is the last one. Sessions are numbered rather than titled. A PRIVATE session is visible only to the members who attended it and to Storyteller-tier roles, who see every session regardless.",
  inputSchema: { campaignId, ...paging },
  annotations: READ_ONLY,
  async handler(args, context) {
    const { cap, from } = pageOf(args);
    const id = args.campaignId as string;
    const data = await context.client.request<{
      sessions: Array<{ id: string }>;
    }>(LIST_SESSIONS, { campaignId: id });

    return {
      data: withCapNote(
        listResult(
          truncate(
            withUris(data.sessions, (each) => sessionUri(id, each)),
            cap,
            from,
          ),
        ),
        data.sessions,
        "sessions",
      ),
    };
  },
};

export const getSession: ToolDefinition = {
  name: "get_session",
  title: "Get a session",
  description:
    "One session with its attendees and every timeline event recorded against it. This is what to read when asked to recap or summarize a session.\n\nThe events come back with their own `visibility`, filtered the same way list_events is: a Storyteller-tier token sees the STORYTELLER ones and a Player does not. A recap written for the table must be built from the PUBLIC ones alone — and must also leave out any participant whose own `visibility` is not PUBLIC: a Storyteller-tier token sees hidden NPCs listed on public events, and naming one in a player-facing recap reveals them.",
  inputSchema: {
    id: z.string().describe("The session's id, from list_sessions."),
  },
  annotations: READ_ONLY,
  async handler(args, context) {
    const session = await readSessionById(args.id as string, context);
    const record = session.payload.session as { sessionNumber?: number };

    return {
      data: session.payload,
      links: [
        link(
          sessionUri(session.campaignId, args.id as string),
          `Session ${record?.sessionNumber ?? ""}`.trim(),
        ),
      ],
    };
  },
};

export const listEvents: ToolDefinition = {
  name: "list_events",
  title: "List timeline events",
  description:
    "The campaign's timeline — every recorded event, whether or not it is tied to a session.\n\nResults come back in timeline order, and `sortOrder` is the number behind it: lower is earlier. The Storyteller sets that order by hand, so it is the campaign's real chronology. `occurredAt` is only a label — do not infer sequence from it, and expect it to disagree with the order sometimes.\n\nEvents are PUBLIC by default, and a PUBLIC event is read by every member including Players and Observers — so most of what comes back here is already published to the table. The exception is the ones marked STORYTELLER: a Storyteller-tier token receives those too, and they are exactly the entries the party has not been told about. Check each result's `visibility` before repeating it into anything player-facing, and remember a Player calling this same tool never sees them at all.",
  inputSchema: { campaignId, ...paging },
  annotations: READ_ONLY,
  async handler(args, context) {
    const { cap, from } = pageOf(args);
    const id = args.campaignId as string;
    const data = await context.client.request<{
      events: Array<{ id: string }>;
    }>(LIST_EVENTS, { campaignId: id });

    return {
      data: withCapNote(
        listResult(
          truncate(
            withUris(data.events, (each) => eventUri(id, each)),
            cap,
            from,
          ),
        ),
        data.events,
        "events",
        TIMELINE_EVENT_CAP,
      ),
    };
  },
};

export const listTags: ToolDefinition = {
  name: "list_tags",
  title: "List tags",
  description:
    "Tags defined in a campaign. Use their ids with search_entities to find everything carrying a tag.",
  inputSchema: { campaignId, ...paging },
  annotations: READ_ONLY,
  async handler(args, context) {
    const { cap, from } = pageOf(args);
    const data = await context.client.request<{ campaignTags: unknown[] }>(
      LIST_TAGS,
      { campaignId: args.campaignId },
    );

    return {
      data: withCapNote(
        listResult(truncate(data.campaignTags, cap, from)),
        data.campaignTags,
        "tags",
      ),
    };
  },
};

export const listCounters: ToolDefinition = {
  name: "list_counters",
  title: "List counters",
  description:
    "The campaign's counters — doom clocks, investigation progress, an artifact's remaining charges. Each reports stepCount, how many steps are filled, whether it is complete, whether the table can see it (`visibleToPlayers`), and the consequence text written on individual steps.\n\nThe consequence text is Storyteller-side on every counter, revealed or not: a player reading a revealed clock sees its name and fill level and nothing else. So a counter step is still the right place for the outcome you do not want read early — unlike an entity description, which is public by default. What a reveal changes is only whether the table watches the clock fill.",
  inputSchema: { campaignId, ...paging },
  annotations: READ_ONLY,
  async handler(args, context) {
    const { cap, from } = pageOf(args);
    const data = await context.client.request<{ counters: unknown[] }>(
      LIST_COUNTERS,
      { campaignId: args.campaignId },
    );

    return {
      data: withCapNote(
        listResult(truncate(data.counters, cap, from)),
        data.counters,
        "counters",
      ),
    };
  },
};

/**
 * The content types searchCampaign accepts. Spelled out here rather than
 * imported from the API's generated schema — this package talks to the API
 * over HTTP and depends on none of its types — and asserted against the live
 * schema by the enum test beside domainConstants.test.ts.
 */
export const SEARCH_RESULT_TYPES = [
  "ENTITY",
  "NOTE",
  "EVENT",
  "SESSION",
  "CHAT_MESSAGE",
] as const;

interface SearchHitPayload {
  id: string;
  type: string;
  title: string | null;
  subtitle: string | null;
  visibility: string | null;
  updatedAt: string;
  author: { user: { displayName: string } } | null;
  snippet: Array<{ text: string }>;
}

export const searchCampaign: ToolDefinition = {
  name: "search_campaign",
  title: "Search a campaign",
  description:
    "Ranked full-text search across a campaign's entities, notes, timeline events, session summaries and chat, in one call.\n\nPrefer this over search_entities and search_notes whenever the query is a phrase rather than a name. Those two filter in this server over a list the API returned, so they can only match what fits in that list and can only reach the fields it carries; this runs in the database, so it reaches note bodies, event descriptions, session summaries and what was actually said at the table — and it cannot be truncated before the query is applied.\n\nResults come grouped by type, each hit carrying a `snippet` centred on the match. Use `types` to search only some of them. Not paginated: relevance is not a stable sort key, so `limit` (default 10, max 50) caps each type and `hasMore` says the cap was hit — narrow the query rather than asking for a next page.\n\nWhat comes back depends on the token owner's role, filtered by the same rules the rest of the API applies. A Storyteller-tier member sees Storyteller-only entities and events, every private note, and private sessions — so results here routinely contain material the players have not seen. A Player sees what they could open directly: public entities plus their own character, shared notes plus handouts addressed to them, public events, sessions they attended, and party chat plus their own whispers. Every hit carries its own `visibility` (an entity's PUBLIC/STORYTELLER/PRIVATE, a note's SHARED/PRIVATE/TARGETED, an event's PUBLIC/STORYTELLER, a session's PUBLIC/PRIVATE, a chat message's PARTY/STORYTELLER/WHISPER): check it before quoting a hit into anything player-facing. Chat hits have no uri — the snippet is the message.\n\n`hasMore` and the counts describe only what you may read, so neither can tell you how much was withheld.\n\nSearch is rate limited (about 120 searches a minute per account and per address): refine one query rather than firing many variations, and if a call is refused as rate limited, wait the time it names.",
  inputSchema: {
    campaignId,
    query: z
      .string()
      .describe(
        'Words to search for. All of them must match; the last is prefix-matched, so "marc" finds Marcus. Most punctuation separates words, but host names, emails, file names and decimals ("harrow.com", "3.5") are matched whole, and a pasted URL or file path finds the text it was pasted into.',
      ),
    types: z
      .array(z.enum(SEARCH_RESULT_TYPES))
      .optional()
      .describe("Restrict to these content types. Omit to search all five."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .optional()
      .describe("Hits per content type, 1-50. Defaults to 10."),
  },
  annotations: READ_ONLY,
  async handler(args, context) {
    const id = args.campaignId as string;

    const data = await context.client.request<{
      searchCampaign: {
        totalCount: number;
        groups: Array<{
          type: string;
          hasMore: boolean;
          hits: SearchHitPayload[];
        }>;
      };
    }>(SEARCH_CAMPAIGN, {
      campaignId: id,
      query: args.query as string,
      types: (args.types as string[] | undefined) ?? null,
      limit: (args.limit as number | undefined) ?? null,
    });

    // Empty groups are dropped: the GraphQL shape keeps them so a UI can
    // render a zero beside a section header, and nothing reading this wants
    // four lines saying nothing matched.
    const groups = data.searchCampaign.groups
      .filter((group) => group.hits.length > 0)
      .map((group) => ({
        type: group.type,
        hasMore: group.hasMore,
        hits: group.hits.map((hit) =>
          compact({
            uri: searchHitUri(id, hit),
            id: hit.id,
            type: hit.type,
            // A chat message has no title; its author is the identity worth
            // showing in its place.
            title: hit.title ?? hit.author?.user.displayName ?? null,
            subtitle: hit.subtitle,
            visibility: hit.visibility,
            author: hit.author?.user.displayName ?? null,
            snippet: hit.snippet.map((segment) => segment.text).join(""),
            updatedAt: hit.updatedAt,
          }),
        ),
      }));

    return {
      data: { totalCount: data.searchCampaign.totalCount, groups },
    };
  },
};

/**
 * A `campaign://` uri for the hit types that have one, so a result can be
 * re-read without a second search. Chat messages have no resource of their
 * own; their hits carry no uri rather than a broken one.
 */
function searchHitUri(
  campaignId: string,
  hit: SearchHitPayload,
): string | undefined {
  switch (hit.type) {
    case "ENTITY":
      return entityUri(campaignId, hit.id);
    case "NOTE":
      return noteUri(campaignId, hit.id);
    case "EVENT":
      return eventUri(campaignId, hit.id);
    case "SESSION":
      return sessionUri(campaignId, hit.id);
    default:
      return undefined;
  }
}

export const readTools: ToolDefinition[] = [
  listCampaigns,
  getCampaignOverview,
  getSystemSchema,
  searchCampaign,
  searchEntities,
  getEntity,
  listRelationships,
  searchNotes,
  getNote,
  listSessions,
  getSession,
  listEvents,
  listTags,
  listCounters,
];
