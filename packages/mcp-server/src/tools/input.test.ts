import { describe, expect, it } from "vitest";
import { z } from "zod";

import { toInput } from "./input";
import { updateEntity, createEntity } from "./entityTools";
import { createNote, updateNote } from "./noteTools";
import { updateCounter } from "./counterTools";
import { moveEvent, updateEvent } from "./eventTools";
import type { ToolContext } from "./types";

/**
 * The regression these exist for.
 *
 * Mutation inputs used to be built with `compact` — the same helper that
 * shapes tool *output*, where dropping an empty value saves tokens and loses
 * nothing. On the way in it lost the request: `NoteService`, `EntityService`
 * and `CounterService` each gate on `dto.x !== undefined`, so `content: ""`,
 * `recipientIds: []` and `description: null` are all real instructions, and all
 * three were deleted before the request left. The call returned 200 with the
 * record unchanged and nothing said otherwise — the exact silent-success
 * failure the tool descriptions warn models about everywhere else.
 */
function contextFor(): {
  context: ToolContext;
  sent: Array<Record<string, unknown>>;
} {
  const sent: Array<Record<string, unknown>> = [];

  const context = {
    client: {
      async request(_document: string, variables: Record<string, unknown>) {
        sent.push(variables);

        return {
          updateNote: {},
          updateEntity: {},
          updateCounter: {},
          updateEvent: {},
          createEntity: {},
        };
      },
    },
  } as unknown as ToolContext;

  return { context, sent };
}

describe("toInput", () => {
  it("drops undefined, which is the only value meaning 'not mentioned'", () => {
    expect(toInput({ a: 1, b: undefined })).toEqual({ a: 1 });
  });

  it("still drops empty values on fields that did not declare them clearable", () => {
    expect(toInput({ a: null, b: "", c: [], d: 1 })).toEqual({ d: 1 });
  });

  it("keeps an empty value on a clearable field", () => {
    expect(
      toInput(
        { content: "", recipientIds: [], title: "" },
        { clearable: ["content", "recipientIds"] },
      ),
    ).toEqual({ content: "", recipientIds: [] });
  });

  it("keeps false and zero, which are answers", () => {
    expect(toInput({ isPlayerCharacter: false, filled: 0 })).toEqual({
      isPlayerCharacter: false,
      filled: 0,
    });
  });

  it("does not recurse, so a nested null survives", () => {
    // A step whose description is null is a step asking to have its
    // consequence text cleared, and a sheet key set to null is a field being
    // cleared. The old recursive scrub ate both.
    expect(
      toInput({
        steps: [{ index: 3, description: null }],
        extensionValues: { light: null },
      }),
    ).toEqual({
      steps: [{ index: 3, description: null }],
      extensionValues: { light: null },
    });
  });
});

describe("clearing a field through the tools that allow it", () => {
  it("blanks a note body with an empty string", async () => {
    const { context, sent } = contextFor();

    await updateNote.handler({ id: "n1", content: "" }, context);

    expect(sent[0].input).toEqual({ id: "n1", content: "" });
  });

  it("clears an entity description with an empty string", async () => {
    const { context, sent } = contextFor();

    await updateEntity.handler({ id: "e1", description: "" }, context);

    expect(sent[0].input).toEqual({ id: "e1", description: "" });
  });

  it("clears a counter description with an explicit null", async () => {
    const { context, sent } = contextFor();

    await updateCounter.handler({ id: "k1", description: null }, context);

    expect(sent[0].input).toEqual({ id: "k1", description: null });
  });

  it("still clears an event description and session link", async () => {
    const { context, sent } = contextFor();

    await updateEvent.handler(
      { id: "ev1", description: null, sessionId: null },
      context,
    );

    expect(sent[0].input).toEqual({
      id: "ev1",
      description: null,
      sessionId: null,
    });
  });

  it("leaves an unmentioned field out entirely", async () => {
    const { context, sent } = contextFor();

    await updateNote.handler({ id: "n1", title: "Ledger" }, context);

    expect(sent[0].input).toEqual({ id: "n1", title: "Ledger" });
  });

  it("does not invent an empty value on a create", async () => {
    const { context, sent } = contextFor();

    await createEntity.handler(
      { campaignId: "c1", name: "Marla", type: "NPC", category: "CHARACTER" },
      context,
    );

    expect(sent[0].input).toEqual({
      campaignId: "c1",
      name: "Marla",
      type: "NPC",
      category: "CHARACTER",
    });
  });
});

/**
 * The other half of the rule. A field that is NOT clearable has its empty
 * value dropped by toInput, so an empty string there used to arrive as
 * "omitted" — `afterEventId: ""` moved an event to the very start of the
 * timeline, `expectedUpdatedAt: ""` skipped the concurrency check. The schemas
 * refuse those values instead, so the model hears about it.
 */
describe("refusing an empty value on a field that cannot be cleared", () => {
  it.each([
    ["move_event", moveEvent, { eventId: "ev1", afterEventId: "" }],
    ["update_note title", updateNote, { id: "n1", title: "" }],
    [
      "update_note expectedUpdatedAt",
      updateNote,
      { id: "n1", expectedUpdatedAt: "" },
    ],
    // An empty list on a TARGETED note is refused by the domain, and on any
    // other note changes nothing; un-targeting is a visibility change.
    ["update_note recipientIds", updateNote, { id: "n1", recipientIds: [] }],
    [
      "create_note parentNoteId",
      createNote,
      { campaignId: "c1", title: "T", parentNoteId: "" },
    ],
    ["update_entity name", updateEntity, { id: "e1", name: "" }],
    ["update_entity type", updateEntity, { id: "e1", type: "" }],
    ["update_event title", updateEvent, { id: "ev1", title: "" }],
    ["update_event occurredAt", updateEvent, { id: "ev1", occurredAt: "" }],
    ["update_counter name", updateCounter, { id: "k1", name: "" }],
  ] as const)("%s", (_name, tool, args) => {
    expect(z.object(tool.inputSchema).safeParse(args).success).toBe(false);
  });

  it("still accepts omitting those fields", () => {
    expect(
      z.object(moveEvent.inputSchema).safeParse({ eventId: "ev1" }).success,
    ).toBe(true);
    expect(
      z.object(updateNote.inputSchema).safeParse({ id: "n1" }).success,
    ).toBe(true);
  });

  it("tells a model how to un-target a note instead", () => {
    expect(updateNote.description).toMatch(/SHARED or PRIVATE/);
    expect(updateNote.description).not.toMatch(/empty recipientIds list/);
  });
});
