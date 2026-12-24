import { describe, expect, it, vi } from "vitest";

import {
  ATTACH_EVENT_PARTICIPANT,
  CREATE_EVENT,
  DETACH_EVENT_PARTICIPANT,
  MOVE_EVENT,
  UPDATE_EVENT,
} from "../client/operations";
import { CampaignOSError } from "../client/errors";
import { createEvent, moveEvent, updateEvent } from "./writeTools";
import type { ToolContext } from "./types";

/**
 * A context whose client answers each document from a lookup, and records what
 * it was asked for. A value may be a function, for the per-call behaviour the
 * participant loop needs.
 */
function contextFor(
  responses: Record<
    string,
    unknown | ((variables: Record<string, unknown>) => unknown)
  >,
) {
  const request = vi.fn(
    async (document: string, variables: Record<string, unknown>) => {
      const match = Object.entries(responses).find(
        ([key]) => key === document.trim(),
      );

      if (!match) {
        return {};
      }

      return typeof match[1] === "function"
        ? (match[1] as (v: Record<string, unknown>) => unknown)(variables)
        : match[1];
    },
  );

  return {
    context: {
      client: { request },
      allowedRoots: [],
    } as unknown as ToolContext,
    request,
  };
}

const EVENT = {
  id: "ev1",
  title: "The vault opens",
  occurredAt: "Day 014",
  sessionId: "s1",
};

describe("create_event", () => {
  it("creates the event and returns it", async () => {
    const { context, request } = contextFor({
      [CREATE_EVENT.trim()]: { createEvent: EVENT },
    });

    const result = await createEvent.handler(
      {
        campaignId: "c1",
        title: "The vault opens",
        occurredAt: "Day 014",
        sessionId: "s1",
      },
      context,
    );

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0].trim()).toBe(CREATE_EVENT.trim());
    expect(request.mock.calls[0][1]).toEqual({
      input: {
        campaignId: "c1",
        title: "The vault opens",
        occurredAt: "Day 014",
        sessionId: "s1",
      },
    });
    expect(result.data).toEqual(EVENT);
  });

  it("forwards a STORYTELLER visibility to the mutation", async () => {
    const { context, request } = contextFor({
      [CREATE_EVENT.trim()]: {
        createEvent: { ...EVENT, visibility: "STORYTELLER" },
      },
    });

    const result = await createEvent.handler(
      {
        campaignId: "c1",
        title: "The vault opens",
        occurredAt: "Day 014",
        visibility: "STORYTELLER",
      },
      context,
    );

    expect(request.mock.calls[0][1]).toEqual({
      input: {
        campaignId: "c1",
        title: "The vault opens",
        occurredAt: "Day 014",
        visibility: "STORYTELLER",
      },
    });
    // Echoed back so the caller can see what was actually stored rather than
    // assuming the level it asked for is the level that landed.
    expect(result.data).toMatchObject({ visibility: "STORYTELLER" });
  });

  it("drops empty optional fields from the input rather than sending nulls", async () => {
    const { context, request } = contextFor({
      [CREATE_EVENT.trim()]: { createEvent: EVENT },
    });

    await createEvent.handler(
      {
        campaignId: "c1",
        title: "A founding",
        occurredAt: "Year 1180",
        description: undefined,
        sessionId: undefined,
      },
      context,
    );

    expect(request.mock.calls[0][1]).toEqual({
      input: { campaignId: "c1", title: "A founding", occurredAt: "Year 1180" },
    });
  });

  it("does not send participantIds to createEvent — the API has no such field", async () => {
    const { context, request } = contextFor({
      [CREATE_EVENT.trim()]: { createEvent: EVENT },
      [ATTACH_EVENT_PARTICIPANT.trim()]: {
        attachParticipant: { ...EVENT, participants: [{ id: "e1" }] },
      },
    });

    await createEvent.handler(
      {
        campaignId: "c1",
        title: "The vault opens",
        occurredAt: "Day 014",
        participantIds: ["e1"],
      },
      context,
    );

    expect(request.mock.calls[0][1]).toEqual({
      input: {
        campaignId: "c1",
        title: "The vault opens",
        occurredAt: "Day 014",
      },
    });
  });

  it("attaches each participant after creating the event", async () => {
    const { context, request } = contextFor({
      [CREATE_EVENT.trim()]: { createEvent: EVENT },
      [ATTACH_EVENT_PARTICIPANT.trim()]: (variables) => ({
        attachParticipant: {
          ...EVENT,
          participants: [{ id: variables.entityId, name: "Wren" }],
        },
      }),
    });

    const result = await createEvent.handler(
      {
        campaignId: "c1",
        title: "The vault opens",
        occurredAt: "Day 014",
        participantIds: ["e1", "e2"],
      },
      context,
    );

    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[1][1]).toEqual({
      eventId: "ev1",
      entityId: "e1",
    });
    expect(request.mock.calls[2][1]).toEqual({
      eventId: "ev1",
      entityId: "e2",
    });
    // The last attach's response is the authoritative participant list.
    expect(result.data).toMatchObject({
      id: "ev1",
      participants: [{ id: "e2" }],
    });
  });

  it("reports a rejected participant instead of failing the whole call", async () => {
    // The event already exists by the time an attach fails. Throwing here
    // would tell the model the create failed and invite a duplicate.
    const { context } = contextFor({
      [CREATE_EVENT.trim()]: { createEvent: EVENT },
      [ATTACH_EVENT_PARTICIPANT.trim()]: (variables) => {
        if (variables.entityId === "wrong-campaign") {
          throw new Error("Entity does not belong to this campaign.");
        }

        return {
          attachParticipant: {
            ...EVENT,
            participants: [{ id: variables.entityId }],
          },
        };
      },
    });

    const result = await createEvent.handler(
      {
        campaignId: "c1",
        title: "The vault opens",
        occurredAt: "Day 014",
        participantIds: ["wrong-campaign", "e2"],
      },
      context,
    );

    const data = result.data as Record<string, unknown>;

    expect(data.id).toBe("ev1");
    expect(data.participantsRejected).toEqual([
      {
        entityId: "wrong-campaign",
        error: "Entity does not belong to this campaign.",
      },
    ]);
    // The note has one job: keep the model from retrying the create, and
    // point it at the tool that actually fixes the half that failed.
    expect(data.note).toMatch(/do NOT call create_event again/);
    expect(data.note).toMatch(/update_event's addParticipantIds/);
    // The one that worked still landed.
    expect(data.participants).toEqual([{ id: "e2" }]);
  });

  it("still returns the created event when every participant is rejected", async () => {
    const { context } = contextFor({
      [CREATE_EVENT.trim()]: { createEvent: EVENT },
      [ATTACH_EVENT_PARTICIPANT.trim()]: () => {
        throw new Error("Entity not found.");
      },
    });

    const result = await createEvent.handler(
      {
        campaignId: "c1",
        title: "The vault opens",
        occurredAt: "Day 014",
        participantIds: ["nope"],
      },
      context,
    );

    expect(result.data).toMatchObject({ id: "ev1", title: "The vault opens" });
  });

  it("makes no attach calls when no participants were given", async () => {
    const { context, request } = contextFor({
      [CREATE_EVENT.trim()]: { createEvent: EVENT },
    });

    await createEvent.handler(
      {
        campaignId: "c1",
        title: "The vault opens",
        occurredAt: "Day 014",
        participantIds: [],
      },
      context,
    );

    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("create_event when a participant step is refused for the caller's sake", () => {
  it("stops at the first refusal and says why, rather than blaming the ids", async () => {
    const attach = vi.fn(async () => {
      throw new CampaignOSError("Too many requests.", "TOO_MANY_REQUESTS");
    });
    const { context } = contextFor({
      [CREATE_EVENT.trim()]: { createEvent: EVENT },
      [ATTACH_EVENT_PARTICIPANT.trim()]: attach,
    });

    const result = await createEvent.handler(
      {
        campaignId: "c1",
        title: "The vault opens",
        occurredAt: "Day 014",
        participantIds: ["e1", "e2", "e3"],
      },
      context,
    );
    const data = result.data as {
      participantsRejected: Array<{ entityId: string; code?: string }>;
      note: string;
    };

    expect(attach).toHaveBeenCalledTimes(1);
    expect(data.participantsRejected.map((entry) => entry.entityId)).toEqual([
      "e1",
      "e2",
      "e3",
    ]);
    expect(data.participantsRejected[0]!.code).toBe("TOO_MANY_REQUESTS");
    expect(data.note).toMatch(/do NOT call create_event again/);
    expect(data.note).toMatch(/TOO_MANY_REQUESTS/);
    expect(data.note).not.toMatch(/another campaign/);
  });
});

describe("participant steps on an archived campaign", () => {
  it("stops at the first refusal and says the campaign is read-only", async () => {
    const attach = vi.fn(async () => {
      throw new CampaignOSError("This campaign is archived.", "BAD_USER_INPUT");
    });
    const { context } = contextFor({
      [CREATE_EVENT.trim()]: { createEvent: EVENT },
      [ATTACH_EVENT_PARTICIPANT.trim()]: attach,
    });

    const result = await createEvent.handler(
      {
        campaignId: "c1",
        title: "The vault opens",
        occurredAt: "Day 014",
        participantIds: ["e1", "e2"],
      },
      context,
    );
    const note = (result.data as { note: string }).note;

    expect(attach).toHaveBeenCalledTimes(1);
    expect(note).toMatch(/archived and read-only/);
    expect(note).not.toMatch(/another campaign/);
  });
});

describe("update_event", () => {
  const UPDATED = {
    id: "ev1",
    title: "The vault finally opens",
    occurredAt: "Day 014",
    visibility: "PUBLIC",
    participants: [{ id: "e1", name: "Wren" }],
  };

  it("sends only the fields it was given", async () => {
    const { context, request } = contextFor({
      [UPDATE_EVENT.trim()]: { updateEvent: UPDATED },
    });

    const result = await updateEvent.handler(
      { id: "ev1", title: "The vault finally opens" },
      context,
    );

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0].trim()).toBe(UPDATE_EVENT.trim());
    expect(request.mock.calls[0][1]).toEqual({
      input: { id: "ev1", title: "The vault finally opens" },
    });
    expect(result.data).toMatchObject({ title: "The vault finally opens" });
  });

  // The one place compact() must not be trusted: a null here is the clear,
  // not an unfilled optional, and dropping it would report success for a
  // change that never happened.
  it("keeps an explicit null on description and sessionId", async () => {
    const { context, request } = contextFor({
      [UPDATE_EVENT.trim()]: { updateEvent: UPDATED },
    });

    await updateEvent.handler(
      { id: "ev1", description: null, sessionId: null },
      context,
    );

    expect(request.mock.calls[0][1]).toEqual({
      input: { id: "ev1", description: null, sessionId: null },
    });
  });

  it("still drops the optionals that were simply not passed", async () => {
    const { context, request } = contextFor({
      [UPDATE_EVENT.trim()]: { updateEvent: UPDATED },
    });

    await updateEvent.handler(
      {
        id: "ev1",
        occurredAt: "Day 015",
        title: undefined,
        description: undefined,
      },
      context,
    );

    expect(request.mock.calls[0][1]).toEqual({
      input: { id: "ev1", occurredAt: "Day 015" },
    });
  });

  it("refuses a call that would change nothing", async () => {
    const { context, request } = contextFor({});

    await expect(updateEvent.handler({ id: "ev1" }, context)).rejects.toThrow(
      /Nothing to change/,
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("detaches before it attaches, and returns the resulting cast", async () => {
    const { context, request } = contextFor({
      [ATTACH_EVENT_PARTICIPANT.trim()]: (variables) => ({
        attachParticipant: {
          ...UPDATED,
          participants: [{ id: variables.entityId, name: "Wren" }],
        },
      }),
      [DETACH_EVENT_PARTICIPANT.trim()]: {
        detachParticipant: { ...UPDATED, participants: [] },
      },
    });

    const result = await updateEvent.handler(
      { id: "ev1", addParticipantIds: ["e2"], removeParticipantIds: ["e1"] },
      context,
    );

    // No updateEvent call at all: nothing but participants changed, and an
    // input of only an id is a write with no change.
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0][0].trim()).toBe(
      DETACH_EVENT_PARTICIPANT.trim(),
    );
    expect(request.mock.calls[0][1]).toEqual({
      eventId: "ev1",
      entityId: "e1",
    });
    expect(request.mock.calls[1][0].trim()).toBe(
      ATTACH_EVENT_PARTICIPANT.trim(),
    );
    expect(result.data).toMatchObject({ participants: [{ id: "e2" }] });
  });

  it("updates the fields first, then the cast", async () => {
    const { context, request } = contextFor({
      [UPDATE_EVENT.trim()]: { updateEvent: UPDATED },
      [ATTACH_EVENT_PARTICIPANT.trim()]: {
        attachParticipant: {
          ...UPDATED,
          participants: [{ id: "e1" }, { id: "e2" }],
        },
      },
    });

    const result = await updateEvent.handler(
      { id: "ev1", visibility: "STORYTELLER", addParticipantIds: ["e2"] },
      context,
    );

    expect(request.mock.calls[0][0].trim()).toBe(UPDATE_EVENT.trim());
    expect(request.mock.calls[1][0].trim()).toBe(
      ATTACH_EVENT_PARTICIPANT.trim(),
    );
    // The last response wins, so the payload is the event after both halves
    // rather than after the mutation the caller happened to name first.
    expect(result.data).toMatchObject({
      participants: [{ id: "e1" }, { id: "e2" }],
    });
  });

  it("refuses an id named in both participant lists", async () => {
    const { context, request } = contextFor({});

    await expect(
      updateEvent.handler(
        {
          id: "ev1",
          addParticipantIds: ["e1"],
          removeParticipantIds: ["e1"],
        },
        context,
      ),
    ).rejects.toThrow(/both addParticipantIds and removeParticipantIds/);
    expect(request).not.toHaveBeenCalled();
  });

  it("reports a rejected participant without failing the saved field changes", async () => {
    const { context } = contextFor({
      [UPDATE_EVENT.trim()]: { updateEvent: UPDATED },
      [ATTACH_EVENT_PARTICIPANT.trim()]: (variables) => {
        if (variables.entityId === "wrong-campaign") {
          throw new Error("Entity does not belong to this campaign.");
        }

        return {
          attachParticipant: {
            ...UPDATED,
            participants: [{ id: variables.entityId }],
          },
        };
      },
    });

    const result = await updateEvent.handler(
      {
        id: "ev1",
        title: "The vault finally opens",
        addParticipantIds: ["wrong-campaign", "e2"],
      },
      context,
    );

    const data = result.data as Record<string, unknown>;

    expect(data.participantsRejected).toEqual([
      {
        entityId: "wrong-campaign",
        action: "add",
        error: "Entity does not belong to this campaign.",
      },
    ]);
    // The title is already saved, so the note must not send the model back to
    // re-send the whole update.
    expect(data.note).toMatch(/do not re-send the whole update/);
    expect(data.participants).toEqual([{ id: "e2" }]);
  });

  it("names the event even when every participant step failed", async () => {
    const { context } = contextFor({
      [DETACH_EVENT_PARTICIPANT.trim()]: () => {
        throw new Error("Event not found.");
      },
    });

    const result = await updateEvent.handler(
      { id: "ev1", removeParticipantIds: ["e1"] },
      context,
    );

    expect(result.data).toMatchObject({ id: "ev1" });
  });
});

describe("update_event's description", () => {
  it("sends reordering to move_event rather than to occurredAt", () => {
    expect(updateEvent.description).toMatch(/cannot do is move it/);
    expect(updateEvent.description).toMatch(/move_event/);
  });

  it("warns that widening visibility publishes what is already written", () => {
    expect(updateEvent.description).toMatch(/Widening visibility/);
    expect(updateEvent.description).toMatch(/before\* widening/);
  });

  it("says how to clear a field, since an empty string is not it", () => {
    expect(updateEvent.description).toMatch(/Pass `null`/);
    expect(updateEvent.inputSchema.description?.safeParse(null).success).toBe(
      true,
    );
    expect(updateEvent.inputSchema.sessionId?.safeParse(null).success).toBe(
      true,
    );
    // occurredAt has no unset state — the API raises rather than clearing it.
    expect(updateEvent.inputSchema.occurredAt?.safeParse(null).success).toBe(
      false,
    );
  });
});

describe("move_event", () => {
  it("sends both ids and returns the event's new position", async () => {
    const { context, request } = contextFor({
      [MOVE_EVENT.trim()]: {
        moveEvent: { id: "ev1", title: "The vault opens", sortOrder: 3 },
      },
    });

    const result = await moveEvent.handler(
      { eventId: "ev1", afterEventId: "ev9" },
      context,
    );

    expect(request.mock.calls[0][0].trim()).toBe(MOVE_EVENT.trim());
    expect(request.mock.calls[0][1]).toEqual({
      eventId: "ev1",
      afterEventId: "ev9",
    });
    expect(result.data).toMatchObject({ sortOrder: 3 });
  });

  it("omits afterEventId entirely when moving to the front", async () => {
    // compact() must drop it rather than send null: the API treats an absent
    // anchor as "move to the start", and an explicit null would mean the same
    // thing only by accident.
    const { context, request } = contextFor({
      [MOVE_EVENT.trim()]: { moveEvent: { id: "ev1", sortOrder: 1 } },
    });

    await moveEvent.handler({ eventId: "ev1" }, context);

    expect(request.mock.calls[0][1]).toEqual({ eventId: "ev1" });
  });
});

describe("create_event's description", () => {
  // The two things a model cannot discover from the schema, and both fail
  // silently: an event defaults to the whole table, and occurredAt is
  // string-sorted, so "Day 2" lands after "Day 10".
  it("says events default to PUBLIC and names the way to narrow them", () => {
    expect(createEvent.description).toMatch(/default to PUBLIC/);
    expect(createEvent.description).toMatch(/visibility STORYTELLER/);
  });

  it("offers only the two levels an event actually has", () => {
    const visibility = createEvent.inputSchema.visibility;

    expect(visibility?.description).toMatch(/no PRIVATE level here/);
    expect(
      visibility?.safeParse ? visibility.safeParse("PRIVATE").success : true,
    ).toBe(false);
    expect(visibility?.safeParse("STORYTELLER").success).toBe(true);
    // Optional: omitting it must stay legal, since PUBLIC is the server default.
    expect(visibility?.safeParse(undefined).success).toBe(true);
  });

  // The inverse of what this used to assert. occurredAt was the sort key and
  // this text taught models to pad numbers around localeCompare; sortOrder
  // replaced it, so the padding advice would now be actively misleading.
  it("says occurredAt is a label that does not decide position", () => {
    const occurredAt = createEvent.inputSchema.occurredAt.description ?? "";

    expect(occurredAt).toMatch(/does \*not\* decide where/i);
    expect(occurredAt).toMatch(/move_event/);
    expect(occurredAt).toMatch(/list_events/);
    expect(occurredAt).not.toMatch(/pad numbers to a fixed width/);
  });

  it("tells the writer that a new event lands at the end", () => {
    expect(createEvent.description).toMatch(/appended to the \*\*end\*\*/);
    expect(createEvent.description).toMatch(/move_event/);
  });
});

describe("the participant cap", () => {
  it("stops attaching once the API reports the cast is full", async () => {
    const { context, request } = contextFor({
      [CREATE_EVENT.trim()]: { createEvent: EVENT },
      [ATTACH_EVENT_PARTICIPANT.trim()]: (
        variables: Record<string, unknown>,
      ) => {
        if (variables.entityId === "e1") {
          return { attachParticipant: { ...EVENT, participants: [] } };
        }
        throw new CampaignOSError(
          "An event can have at most 100 participants.",
          "BAD_USER_INPUT",
        );
      },
    });

    const result = await createEvent.handler(
      {
        campaignId: "c1",
        title: "The vault opens",
        occurredAt: "Day 014",
        participantIds: ["e1", "e2", "e3", "e4"],
      },
      context,
    );

    // create + e1 + e2 (refused at the cap); e3 and e4 are not tried.
    expect(request).toHaveBeenCalledTimes(3);
    const data = result.data as {
      participantsRejected: Array<{ entityId: string }>;
      note: string;
    };
    expect(data.participantsRejected.map((entry) => entry.entityId)).toEqual([
      "e2",
      "e3",
      "e4",
    ]);
    expect(data.note).toMatch(/maximum of 100 participants/);
    expect(data.note).not.toMatch(/another campaign/);
  });
});
