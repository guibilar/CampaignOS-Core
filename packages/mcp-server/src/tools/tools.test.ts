import { describe, expect, it } from "vitest";

import { SERVER_INSTRUCTIONS, allTools, toolsFor } from "../server";
import { WRITE_REQUIREMENTS, WRITE_TOKEN_REQUIREMENT } from "./factories";
import { readTools } from "./readTools";
import { writeTools } from "./writeTools";

describe("the tool surface", () => {
  it("is the 28 tools the plan scoped", () => {
    // 14, not the plan's 13: search_campaign was added once the API grew a
    // real full-text search (KAN-280), closing the plan's deferred item.
    expect(readTools).toHaveLength(14);
    // 14, not the plan's 13: update_event was added after the fact, closing
    // the one gap the plan left open — an event was writable exactly once.
    expect(writeTools).toHaveLength(14);
    expect(allTools).toHaveLength(28);
  });

  it("drops the three upload tools only when no image source is enabled", () => {
    const uploads = [
      "upload_entity_image",
      "upload_event_image",
      "upload_note_attachment",
    ];

    // The hosted /mcp route: no local roots, no remote fetching.
    const hosted = toolsFor({ allowRemoteImages: false, allowedRoots: [] });
    expect(hosted).toHaveLength(25);
    expect(hosted.map((tool) => tool.name)).not.toEqual(
      expect.arrayContaining([uploads[0]]),
    );
    expect(hosted.some((tool) => uploads.includes(tool.name))).toBe(false);

    expect(toolsFor({ allowRemoteImages: true })).toHaveLength(28);
    expect(
      toolsFor({ allowRemoteImages: false, allowedRoots: ["/tmp"] }),
    ).toHaveLength(28);
    expect(
      allTools.filter((tool) => tool.needsImageSource).map((t) => t.name),
    ).toEqual(uploads);
  });

  it("tells every write tool's caller what credential it needs", () => {
    // This sentence used to appear on five of the fourteen and nowhere on the
    // other nine, which are equally write-scoped — so a model reading
    // update_note learned nothing about why its call might come back FORBIDDEN
    // while the one reading create_event did. The factories append it; the
    // three hand-written writers call withWriteRequirement. This is what makes
    // that uniform rather than hopeful.
    writeTools.forEach((tool) =>
      expect(tool.description, tool.name).toContain(WRITE_TOKEN_REQUIREMENT),
    );
  });

  // The requirement used to name the Storyteller tier on all fourteen, so a
  // Player's assistant was told it could not write its own notes or edit its
  // user's own character — both of which the API allows.
  it("states who may call each write tool the way the API's guards do", () => {
    const requirementOf = (name: string) =>
      writeTools.find((tool) => tool.name === name)!.description;

    expect(requirementOf("create_note")).toContain(
      WRITE_REQUIREMENTS.noteAuthor,
    );
    expect(requirementOf("update_note")).toContain(
      WRITE_REQUIREMENTS.noteEditor,
    );
    expect(requirementOf("upload_note_attachment")).toContain(
      WRITE_REQUIREMENTS.noteEditor,
    );
    expect(requirementOf("update_entity")).toContain(
      WRITE_REQUIREMENTS.entityEditor,
    );
    expect(requirementOf("upload_entity_image")).toContain(
      WRITE_REQUIREMENTS.entityImage,
    );
    expect(requirementOf("create_entity")).toContain(WRITE_REQUIREMENTS.writer);
    expect(requirementOf("create_note")).not.toContain(
      WRITE_REQUIREMENTS.writer,
    );
  });

  it("does not put a write requirement on a read tool", () => {
    readTools.forEach((tool) =>
      expect(tool.description, tool.name).not.toContain(
        WRITE_TOKEN_REQUIREMENT,
      ),
    );
  });

  it("gives every list tool a limit and an offset", () => {
    // list_campaigns was the exception: no cap, no truncation notice, and it
    // is the tool SERVER_INSTRUCTIONS sends a model to first.
    //
    // search_campaign is the other one, and for a reason that is not an
    // oversight: searchCampaign does not paginate at all, because relevance is
    // not a stable sort key across requests. An `offset` here would be a
    // parameter the API cannot honour, which is worse than not offering one —
    // so it caps with `limit` and says so via `hasMore` instead.
    const lists = allTools.filter(
      (tool) =>
        /^(list|search)_/.test(tool.name) && tool.name !== "search_campaign",
    );

    expect(lists.length).toBeGreaterThan(0);
    lists.forEach((tool) => {
      expect(Object.keys(tool.inputSchema), tool.name).toContain("limit");
      expect(Object.keys(tool.inputSchema), tool.name).toContain("offset");
    });
  });

  it("offers search_campaign a limit but no offset", () => {
    const search = allTools.find((tool) => tool.name === "search_campaign");

    expect(Object.keys(search!.inputSchema)).toContain("limit");
    expect(Object.keys(search!.inputSchema)).not.toContain("offset");
  });

  it("uses unique, snake_case names", () => {
    const names = allTools.map((tool) => tool.name);

    expect(new Set(names).size).toBe(names.length);
    names.forEach((name) => expect(name).toMatch(/^[a-z][a-z0-9_]*$/));
  });

  it("describes every tool well enough for a model to choose it", () => {
    allTools.forEach((tool) => {
      expect(tool.description.length).toBeGreaterThan(60);
      expect(tool.title.length).toBeGreaterThan(0);
    });
  });

  it("marks every read tool read-only and every write tool not", () => {
    readTools.forEach((tool) =>
      expect(tool.annotations.readOnlyHint).toBe(true),
    );
    writeTools.forEach((tool) =>
      expect(tool.annotations.readOnlyHint).toBe(false),
    );
  });

  it("marks nothing destructive, because nothing here destroys anything", () => {
    // The guarantee behind this: there is no delete_* or archive_* tool.
    allTools.forEach((tool) =>
      expect(tool.annotations.destructiveHint).toBe(false),
    );
  });

  it("exposes no tool that deletes or archives", () => {
    const names = allTools.map((tool) => tool.name);

    expect(
      names.filter((name) => /delete|archive|remove|revoke/.test(name)),
    ).toEqual([]);
  });

  it("exposes no admin, invite or member-management surface", () => {
    const names = allTools.map((tool) => tool.name).join(" ");

    expect(names).not.toMatch(/admin|invite|ban|password|token/);
  });

  it("tells the model to call get_system_schema before writing a sheet", () => {
    // extensionValues is an opaque JSON blob; without this pointer the model
    // has no way to know which keys are legal and will guess.
    const createEntity = allTools.find((tool) => tool.name === "create_entity");

    expect(createEntity?.description).toContain("get_system_schema");
  });

  it("steers update_entity to the merging patch over the wholesale sheet", () => {
    const updateEntity = allTools.find((tool) => tool.name === "update_entity");

    expect(updateEntity?.description).toMatch(/prefer extensionValuesPatch/);
    expect(updateEntity?.description).toMatch(/replaces the whole sheet/);
    expect(Object.keys(updateEntity?.inputSchema ?? {})).toContain(
      "extensionValuesPatch",
    );
  });

  it("offers update_note the stale-write guard", () => {
    const updateNote = allTools.find((tool) => tool.name === "update_note");

    expect(Object.keys(updateNote?.inputSchema ?? {})).toContain(
      "expectedUpdatedAt",
    );
  });

  it("admits that search_notes filters client-side", () => {
    // An honest limitation stated on the tool beats a model trusting it as a
    // complete search over a large campaign.
    const searchNotes = allTools.find((tool) => tool.name === "search_notes");

    expect(searchNotes?.description).toMatch(/this server, not the database/);
  });

  it("says an entity image upload replaces the previous one", () => {
    const upload = allTools.find((tool) => tool.name === "upload_entity_image");

    expect(upload?.description).toMatch(/Replaces whatever image it had/);
  });

  it("covers counters in both directions", () => {
    const names = allTools.map((tool) => tool.name);

    expect(names).toContain("list_counters");
    expect(names).toContain("create_counter");
    expect(names).toContain("update_counter");
    expect(names).toContain("advance_counter");
  });

  /**
   * The claim these pin used to be the simpler "a counter is Storyteller-only".
   * Since KAN-278 a counter can be revealed to the table, and the sentence a
   * model most needs is the narrower one: what a reveal shows is the clock's
   * face, and the consequence text stays Storyteller-side either way. A
   * description still promising blanket secrecy would be the worst kind of
   * wrong — a model that believes it writes the plot into a step of a clock it
   * then reveals, and nothing complains.
   */
  it("tells the model a counter's consequences stay Storyteller-side even when revealed", () => {
    const listCounters = allTools.find((tool) => tool.name === "list_counters");
    const createCounter = allTools.find(
      (tool) => tool.name === "create_counter",
    );

    expect(listCounters?.description).toMatch(/Storyteller-side on every/);
    expect(listCounters?.description).toMatch(
      /name and fill level and nothing else/,
    );
    expect(createCounter?.description).toMatch(/stay Storyteller-only/);
    expect(createCounter?.description).toMatch(
      /only its name and how full it is/,
    );
  });
});

/**
 * The visibility rules, pinned to what packages/domain actually enforces.
 *
 * Two of these started as corrections: the entity levels claimed PRIVATE was
 * "narrower still" than STORYTELLER when canViewVisibility treats them
 * identically, and the note levels claimed PRIVATE was visible "only to you"
 * when canViewNote grants it to every Storyteller-tier member. Both read as
 * reassurance, which is the worst way for a permission description to be
 * wrong — a model that believes them files a secret one level too wide and
 * nothing complains.
 */
describe("what the tools say about who can see a write", () => {
  const tool = (name: string) => allTools.find((each) => each.name === name);

  function describedFields(name: string): string {
    const found = tool(name);
    const shape = (found?.inputSchema ?? {}) as Record<
      string,
      { description?: string }
    >;

    return Object.values(shape)
      .map((field) => field?.description ?? "")
      .join("\n");
  }

  it("does not claim a PRIVATE entity is narrower than a STORYTELLER one", () => {
    const text = describedFields("create_entity");

    expect(text).toMatch(/identically to STORYTELLER/);
    expect(text).not.toMatch(/narrower still/);
  });

  it("warns that an entity description is player-facing by default", () => {
    expect(tool("create_entity")?.description).toMatch(/default to PUBLIC/);
    expect(describedFields("create_entity")).toMatch(
      /PUBLIC \(the default\) means every member/,
    );
  });

  it("does not claim a PRIVATE note is visible only to its author", () => {
    const text = describedFields("create_note");

    expect(text).toMatch(/Owner\/Storyteller\/Co-Storyteller/);
    expect(text).not.toMatch(/PRIVATE only to you/);
  });

  it("names PRIVATE as where Storyteller-facing material goes", () => {
    // The case the owner hit: a "guide" written for the Storyteller, filed at
    // the SHARED default, is readable by the players it is about.
    expect(tool("create_note")?.description).toMatch(
      /must pass visibility PRIVATE/,
    );
  });

  it("says widening a note publishes what is already in it", () => {
    expect(tool("update_note")?.description).toMatch(/Widening visibility/);
  });

  it("explains that an edge is gated by its endpoints as well", () => {
    expect(describedFields("link_entities")).toMatch(
      /hidden from anyone who cannot see both entities/,
    );
  });

  it("warns that a timeline is PUBLIC by default and may hide STORYTELLER rows", () => {
    const listEvents = tool("list_events")?.description;

    expect(listEvents).toMatch(/PUBLIC by default/);
    expect(listEvents).toMatch(/before repeating it into anything/);
  });

  it("no longer claims other members' private notes are withheld", () => {
    // False for the tokens that matter: a Storyteller-tier caller reads every
    // PRIVATE note in the campaign, including ones it did not write.
    const searchNotes = tool("search_notes");

    expect(searchNotes?.description).not.toMatch(
      /Private notes belonging to others are never returned/,
    );
    expect(searchNotes?.description).toMatch(/including other people's/);
  });

  it("tells a Storyteller-tier reader to check visibility before repeating", () => {
    expect(tool("search_entities")?.description).toMatch(/before repeating it/);
  });
});

/**
 * How a note reaches an entity.
 *
 * `[[wiki link]]` syntax is not guessable and fails silently — an
 * unresolvable label is dropped on save with a successful response and no
 * warning — so the tools have to state it rather than let the model find out
 * by writing a note whose links quietly do not exist.
 */
describe("what the tools say about linking", () => {
  const tool = (name: string) => allTools.find((each) => each.name === name);

  it("gives the full wiki-link syntax on both note writers", () => {
    for (const name of ["create_note", "update_note"]) {
      const text = tool(name)?.description ?? "";

      expect(text).toMatch(/\[\[Label\]\]/);
      expect(text).toMatch(/\[\[Label\|entity:<id>\]\]/);
      expect(text).toMatch(/\[\[Label\|note:<id>\]\]/);
    }
  });

  it("says a note can link to an entity, not only to another note", () => {
    // The old wording said "[[wiki-style links]] to other notes", which is
    // both incomplete and backwards: a bare label resolves to an *entity*
    // first, and only falls through to a note title.
    const text = tool("create_note")?.description ?? "";

    expect(text).toMatch(/point at entities/);
    expect(text).toMatch(/entities win/);
    expect(text).not.toMatch(/wiki-style links\]\] to other notes/);
  });

  it("warns that an unresolvable link is dropped without an error", () => {
    expect(tool("create_note")?.description).toMatch(
      /dropped when the note is saved/,
    );
  });

  it("warns that rewriting a body re-derives its links", () => {
    expect(tool("update_note")?.description).toMatch(/re-derived/);
  });

  it("warns that renaming breaks the bare links pointing at a record", () => {
    expect(tool("update_entity")?.description).toMatch(/\[\[Old Name\]\]/);
    expect(tool("update_note")?.description).toMatch(/\[\[Old Title\]\]/);
  });

  it("distinguishes a relationship edge from a note link", () => {
    // Two different mechanisms a model could confuse: link_entities draws the
    // graph, a [[link]] in prose does not.
    expect(tool("link_entities")?.description).toMatch(/not the only kind/);
    expect(tool("create_note")?.description).toMatch(/use link_entities/);
  });

  it("tells the reader where links come back", () => {
    expect(tool("get_note")?.description).toMatch(/linkedEntities/);
    expect(tool("get_note")?.description).toMatch(/backlinks/);
    expect(tool("get_entity")?.description).toMatch(/backlinks/);
  });
});

// canViewEntitySheet: a character's sheet is the Storyteller tier's and its
// owner's, any other entity's sheet is hidden until made public. The
// instructions used to say a PUBLIC entity's "every sheet value" was readable
// by every Player, which taught the model the opposite of the rule.
describe("sheet visibility wording", () => {
  const entityVisibility = allTools.find((t) => t.name === "create_entity")!;

  it.each([
    ["the server instructions", () => SERVER_INSTRUCTIONS],
    [
      "an entity's visibility",
      () =>
        (entityVisibility.inputSchema!.visibility as { description?: string })
          .description ?? "",
    ],
  ])("%s does not say a PUBLIC entity's sheet is public", (_name, text) => {
    expect(text()).not.toMatch(/every sheet value/);
    expect(text()).toMatch(/Player who owns that character/);
  });
});
