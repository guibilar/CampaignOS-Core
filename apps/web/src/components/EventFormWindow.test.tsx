import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { EventFormWindow } from "./EventFormWindow";
import { formatDate } from "../lib/timestamps";
import type { EventRow } from "./EventFormWindow";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import {
  AttachParticipantDocument,
  CreateEventDocument,
  DetachParticipantDocument,
  EntitiesDocument,
  SessionsDocument,
  UpdateEventDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

const entities = [
  {
    id: "npc-1",
    name: "Theo Vance",
    description: null,
    visibility: "PUBLIC",
    tags: [],
  },
  {
    id: "npc-2",
    name: "Sister Agnes",
    description: null,
    visibility: "PUBLIC",
    tags: [],
  },
];

const sessions = [{ id: "sess-1", sessionNumber: 11, date: "2026-06-29" }];

function setupMocks({
  createEvent = vi
    .fn()
    .mockResolvedValue({ data: { createEvent: { id: "event-3" } } }),
  updateEvent = vi.fn().mockResolvedValue({ data: { updateEvent: {} } }),
  attachParticipant = vi
    .fn()
    .mockResolvedValue({ data: { attachParticipant: {} } }),
  detachParticipant = vi
    .fn()
    .mockResolvedValue({ data: { detachParticipant: {} } }),
  createFetching = false,
} = {}) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === EntitiesDocument) {
      return [{ data: { entities }, fetching: false, stale: false }, vi.fn()];
    }
    if (args.query === SessionsDocument) {
      return [{ data: { sessions }, fetching: false, stale: false }, vi.fn()];
    }

    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === CreateEventDocument) {
      return [
        { fetching: createFetching, error: undefined, stale: false },
        createEvent,
      ];
    }
    if (document === UpdateEventDocument) {
      return [{ fetching: false, error: undefined, stale: false }, updateEvent];
    }
    if (document === AttachParticipantDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        attachParticipant,
      ];
    }
    if (document === DetachParticipantDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        detachParticipant,
      ];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  return { createEvent, updateEvent, attachParticipant, detachParticipant };
}

function renderCreate(onSaved = vi.fn(), onClose = vi.fn()) {
  render(
    <EventFormWindow
      campaignId="camp-1"
      mode={{ mode: "create" }}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
  return { onSaved, onClose };
}

function renderEdit(event: EventRow, onSaved = vi.fn(), onClose = vi.fn()) {
  render(
    <EventFormWindow
      campaignId="camp-1"
      mode={{ mode: "edit", item: event }}
      onSaved={onSaved}
      onClose={onClose}
    />,
  );
  return { onSaved, onClose };
}

describe("EventFormWindow", () => {
  it("creates an event with selected participants and calls onSaved/onClose", async () => {
    const { createEvent, attachParticipant } = setupMocks();
    const user = userEvent.setup();
    const { onSaved, onClose } = renderCreate();

    await user.type(screen.getByLabelText("Title"), "New event");
    await user.type(screen.getByLabelText("Order (in-fiction)"), "Day 3");
    await user.click(screen.getByRole("checkbox", { name: "Theo Vance" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createEvent).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        title: "New event",
        description: null,
        occurredAt: "Day 3",
        sessionId: null,
        visibility: "PUBLIC",
      },
    });
    expect(attachParticipant).toHaveBeenCalledWith({
      eventId: "event-3",
      entityId: "npc-1",
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // A failed attach used to be dropped while the form closed as if saved.
  it("stays open when a participant doesn't attach, and retries without a second event", async () => {
    const attachParticipant = vi
      .fn()
      .mockResolvedValueOnce({ error: { message: "nope" } })
      .mockResolvedValue({ data: { attachParticipant: {} } });
    const { createEvent, updateEvent } = setupMocks({ attachParticipant });
    const user = userEvent.setup();
    const { onClose } = renderCreate();

    await user.type(screen.getByLabelText("Title"), "New event");
    await user.type(screen.getByLabelText("Order (in-fiction)"), "Day 3");
    await user.click(screen.getByRole("checkbox", { name: "Theo Vance" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Couldn't update participants."),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createEvent).toHaveBeenCalledTimes(1);
    expect(updateEvent).toHaveBeenCalledWith({
      input: expect.objectContaining({ id: "event-3" }),
    });
    expect(attachParticipant).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("logs the event under the chosen session", async () => {
    const { createEvent } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Title"), "New event");
    await user.type(screen.getByLabelText("Order (in-fiction)"), "Day 3");
    const picker = screen.getByLabelText("Logged in session");
    await user.click(picker);
    await user.click(
      screen.getByRole("option", { name: `#11 — ${formatDate("2026-06-29")}` }),
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createEvent).toHaveBeenCalledWith({
      input: expect.objectContaining({ sessionId: "sess-1" }),
    });
  });

  it("creates a Storyteller-only event when visibility is changed", async () => {
    const { createEvent } = setupMocks();
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Title"), "The truth about Marla");
    await user.type(screen.getByLabelText("Order (in-fiction)"), "Day 4");
    await user.selectOptions(
      screen.getByLabelText("Visibility"),
      "STORYTELLER",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(createEvent).toHaveBeenCalledWith({
      input: expect.objectContaining({ visibility: "STORYTELLER" }),
    });
  });

  it("seeds the edit form with the event's fields and participants", async () => {
    const event: EventRow = {
      id: "event-1",
      title: "Coterie forms an uneasy alliance",
      description: "They agreed to a truce.",
      occurredAt: "Day 1",
      visibility: "STORYTELLER",
      sessionId: "sess-1",
      session: { id: "sess-1", sessionNumber: 11 },
      participants: [{ id: "npc-1", name: "Theo Vance" }],
    };
    const { updateEvent, attachParticipant, detachParticipant } = setupMocks();
    const user = userEvent.setup();
    renderEdit(event);

    expect(screen.getByLabelText("Title")).toHaveValue(
      "Coterie forms an uneasy alliance",
    );
    expect(screen.getByLabelText("Order (in-fiction)")).toHaveValue("Day 1");
    expect(screen.getByLabelText("Logged in session")).toHaveValue(
      `#11 — ${formatDate("2026-06-29")}`,
    );
    expect(screen.getByLabelText("Visibility")).toHaveValue("STORYTELLER");
    expect(screen.getByRole("checkbox", { name: "Theo Vance" })).toBeChecked();

    await user.click(screen.getByRole("checkbox", { name: "Sister Agnes" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    // Nothing on the event itself was edited, so nothing of it is sent —
    // a stale value must not overwrite a change someone else made meanwhile.
    expect(updateEvent).toHaveBeenCalledWith({ input: { id: "event-1" } });
    expect(attachParticipant).toHaveBeenCalledWith({
      eventId: "event-1",
      entityId: "npc-2",
    });
    expect(detachParticipant).not.toHaveBeenCalled();
  });

  // The API refuses an event past 100 participants one attach at a time, and
  // the form used to let the 101st box be ticked and then report only a
  // generic "Couldn't update participants." after the save.
  it("stops at the participant cap with a stated reason", () => {
    const many = Array.from({ length: 101 }, (_, index) => ({
      id: `npc-${index}`,
      name: `Raider ${index}`,
      description: null,
      visibility: "PUBLIC",
      tags: [],
    }));
    const event: EventRow = {
      id: "event-1",
      title: "The great rite",
      description: null,
      occurredAt: "Day 9",
      visibility: "PUBLIC",
      sessionId: null,
      session: null,
      participants: many.slice(0, 100).map(({ id, name }) => ({ id, name })),
    };
    setupMocks();
    const previous = vi.mocked(useQuery).getMockImplementation();
    vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) =>
      args.query === EntitiesDocument
        ? [{ data: { entities: many }, fetching: false, stale: false }, vi.fn()]
        : previous?.(args as never)) as never);
    renderEdit(event);

    expect(screen.getByRole("checkbox", { name: "Raider 100" })).toBeDisabled();
    expect(
      screen.getByText("An event can have at most 100 participants."),
    ).toBeInTheDocument();
    // Un-ticking stays possible, and frees a slot.
    expect(screen.getByRole("checkbox", { name: "Raider 0" })).toBeEnabled();
  });

  it("sends only the fields the user edited", async () => {
    const event: EventRow = {
      id: "event-1",
      title: "Coterie forms an uneasy alliance",
      description: "They agreed to a truce.",
      occurredAt: "Day 1",
      visibility: "STORYTELLER",
      sessionId: "sess-1",
      session: { id: "sess-1", sessionNumber: 11 },
      participants: [],
    };
    const { updateEvent } = setupMocks();
    const user = userEvent.setup();
    renderEdit(event);

    await user.clear(screen.getByLabelText("Title"));
    await user.type(screen.getByLabelText("Title"), "Truce");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateEvent).toHaveBeenCalledWith({
      input: { id: "event-1", title: "Truce" },
    });
  });

  it("calls onClose without saving when Cancel is clicked", async () => {
    const { createEvent } = setupMocks();
    const user = userEvent.setup();
    const { onClose, onSaved } = renderCreate();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(createEvent).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("reports loading to the window chrome while a save is in flight", () => {
    setupMocks({ createFetching: true });
    const chromeApi = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    render(
      <WindowChromeContext.Provider value={chromeApi}>
        <EventFormWindow
          campaignId="camp-1"
          mode={{ mode: "create" }}
          onSaved={vi.fn()}
          onClose={vi.fn()}
        />
      </WindowChromeContext.Provider>,
    );

    expect(chromeApi.setLoading).toHaveBeenCalledWith(true);
  });
  function chromeStub() {
    return {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
  }

  function renderEditWithChrome(chromeApi: ReturnType<typeof chromeStub>) {
    render(
      <WindowChromeContext.Provider value={chromeApi}>
        <EventFormWindow
          campaignId="camp-1"
          mode={{
            mode: "edit",
            item: {
              id: "event-1",
              title: "The ambush",
              description: null,
              occurredAt: "Day 2",
              visibility: "PUBLIC",
              sessionId: null,
              participants: [],
            },
          }}
          onSaved={vi.fn()}
          onClose={vi.fn()}
        />
      </WindowChromeContext.Provider>,
    );
  }

  // The event form never reported a draft, so Escape, the X, a minimize or
  // a switch to another app on mobile threw it away without asking.
  it("reports a typed edit as unsaved", async () => {
    setupMocks();
    const chromeApi = chromeStub();
    const user = userEvent.setup();
    renderEditWithChrome(chromeApi);
    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(false);

    await user.type(screen.getByLabelText("Title"), "!");

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(true);
  });

  it("reports a participant toggle as unsaved", async () => {
    setupMocks();
    const chromeApi = chromeStub();
    const user = userEvent.setup();
    renderEditWithChrome(chromeApi);

    await user.click(screen.getByRole("checkbox", { name: "Theo Vance" }));

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(true);
  });

  // A Combobox pick fires no DOM change event for the Form's onChange.
  it("reports picking a session as unsaved", async () => {
    setupMocks();
    const chromeApi = chromeStub();
    const user = userEvent.setup();
    renderEditWithChrome(chromeApi);

    await user.click(screen.getByLabelText("Logged in session"));
    await user.click(
      screen.getByRole("option", {
        name: `#11 — ${formatDate("2026-06-29")}`,
      }),
    );

    expect(chromeApi.setHasUnsavedChanges).toHaveBeenLastCalledWith(true);
  });

  // The attaches run after the event write; Save used to re-enable for them,
  // and a second click re-issued the same attaches.
  it("keeps Save disabled while participants are syncing", async () => {
    let releaseAttach: (value: unknown) => void = () => {};
    const attachParticipant = vi.fn(
      () =>
        new Promise((resolve) => {
          releaseAttach = resolve;
        }),
    );
    setupMocks({ attachParticipant });
    const user = userEvent.setup();
    renderCreate();

    await user.type(screen.getByLabelText("Title"), "New event");
    await user.type(screen.getByLabelText("Order (in-fiction)"), "Day 3");
    await user.click(screen.getByRole("checkbox", { name: "Theo Vance" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(attachParticipant).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole("button", { name: /Sav/ }));
    expect(attachParticipant).toHaveBeenCalledTimes(1);

    releaseAttach({ data: { attachParticipant: {} } });
  });

  it("caps text fields at the server's limits", () => {
    setupMocks();
    renderCreate();

    expect(screen.getByLabelText("Title")).toHaveAttribute("maxLength", "255");
    expect(screen.getByLabelText("Description")).toHaveAttribute(
      "maxLength",
      "1000",
    );
    expect(screen.getByLabelText("Order (in-fiction)")).toHaveAttribute(
      "maxLength",
      "255",
    );
  });
});
