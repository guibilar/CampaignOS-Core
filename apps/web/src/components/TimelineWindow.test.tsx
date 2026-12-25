import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { TimelineWindow } from "./TimelineWindow";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import {
  CampaignDocument,
  DeleteEventDocument,
  EntitiesDocument,
  EventsDocument,
  MeDocument,
  MoveEventDocument,
} from "../gql/graphql";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";
import { failRefresh } from "../lib/failQueryStub";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useParams: () => ({ id: "camp-1" }) };
});

vi.mock("../lib/DesktopWindowsContext", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/DesktopWindowsContext")>();
  return { ...actual, useDesktopWindows: vi.fn() };
});

const CURRENT_USER_ID = "user-1";

const ownerMembers = [
  {
    userId: CURRENT_USER_ID,
    role: "OWNER",
    user: { id: CURRENT_USER_ID, displayName: "owner" },
  },
];

const playerMembers = [
  {
    userId: CURRENT_USER_ID,
    role: "PLAYER",
    user: { id: CURRENT_USER_ID, displayName: "player" },
  },
];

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

const events = [
  {
    id: "event-1",
    campaignId: "camp-1",
    title: "Coterie forms an uneasy alliance",
    description: "They agreed to a truce.",
    occurredAt: "Day 1",
    visibility: "PUBLIC",
    sessionId: null,
    session: null,
    participants: [{ id: "npc-1", name: "Theo Vance" }],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "event-2",
    campaignId: "camp-1",
    title: "Blood debt struck with the Prince",
    description: null,
    occurredAt: "Day 2",
    visibility: "STORYTELLER",
    sessionId: "sess-1",
    session: { id: "sess-1", sessionNumber: 11 },
    participants: [{ id: "npc-2", name: "Sister Agnes" }],
    createdAt: "2026-01-02T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
  },
];

function setupMocks({
  members = ownerMembers,
  eventList = events,
  deleteEvent = vi.fn().mockResolvedValue({ data: { deleteEvent: true } }),
  moveEvent = vi.fn().mockResolvedValue({
    data: { moveEvent: { id: "event-2", sortOrder: 1 } },
  }),
  reexecuteEvents = vi.fn(),
  eventsFetching = false,
} = {}) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MeDocument) {
      return [
        {
          data: { me: { id: CURRENT_USER_ID, email: "member@example.com" } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }

    if (args.query === CampaignDocument) {
      return [
        {
          data: { campaign: { id: "camp-1", name: "Campaign", members } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }

    if (args.query === EventsDocument) {
      return [
        { data: { events: eventList }, fetching: eventsFetching, stale: false },
        reexecuteEvents,
      ];
    }

    if (args.query === EntitiesDocument) {
      return [{ data: { entities }, fetching: false, stale: false }, vi.fn()];
    }

    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === DeleteEventDocument) {
      return [{ fetching: false, error: undefined, stale: false }, deleteEvent];
    }

    if (document === MoveEventDocument) {
      return [{ fetching: false, error: undefined, stale: false }, moveEvent];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  return { deleteEvent, moveEvent, reexecuteEvents };
}

function setupDesktopWindows() {
  const openWindow = vi.fn();
  const closeWindow = vi.fn();
  vi.mocked(useDesktopWindows).mockReturnValue(
    createDesktopWindowsStub({ openWindow, closeWindow }),
  );
  return { openWindow, closeWindow };
}

function renderWindow() {
  const chromeApi = {
    setLoading: vi.fn(),
    setOnRefresh: vi.fn(),
    setTitleBarAction: vi.fn(),
    setHasUnsavedChanges: vi.fn(),
  };
  render(
    <WindowChromeContext.Provider value={chromeApi}>
      <MemoryRouter>
        <TimelineWindow />
      </MemoryRouter>
    </WindowChromeContext.Provider>,
  );
  return chromeApi;
}

describe("TimelineWindow", () => {
  it("keeps the list mounted through a refetch once it has data", () => {
    setupMocks({ eventsFetching: true });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.getByText("Coterie forms an uneasy alliance"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Loading/)).not.toBeInTheDocument();
  });

  it("lists events in occurredAt order with participant and session chips", () => {
    setupMocks();
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.getByText("Coterie forms an uneasy alliance"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Blood debt struck with the Prince"),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Theo Vance").length).toBeGreaterThan(0);
    expect(screen.getByText("#11")).toBeInTheDocument();
  });

  it("renders the server's order verbatim, without re-sorting on occurredAt", () => {
    // The server orders by sortOrder; occurredAt is only a label. This list
    // arrives with the two disagreeing, and the old client-side
    // localeCompare would have flipped it.
    setupMocks({
      eventList: [
        { ...events[1], occurredAt: "Day 9" },
        { ...events[0], occurredAt: "Day 1" },
      ],
    });
    setupDesktopWindows();
    renderWindow();

    const titles = screen
      .getAllByRole("listitem")
      .map((item) => item.textContent ?? "");

    expect(titles[0]).toContain("Blood debt struck with the Prince");
    expect(titles[1]).toContain("Coterie forms an uneasy alliance");
  });

  describe("reordering", () => {
    it("offers a reorder handle per row to a writer", () => {
      setupMocks();
      setupDesktopWindows();
      renderWindow();

      expect(screen.getAllByRole("button", { name: /^Reorder / })).toHaveLength(
        2,
      );
    });

    it("offers none to a Player", () => {
      setupMocks({ members: playerMembers });
      setupDesktopWindows();
      renderWindow();

      expect(
        screen.queryByRole("button", { name: /^Reorder / }),
      ).not.toBeInTheDocument();
    });

    it("disables the handles and says why while a filter is narrowing the list", async () => {
      setupMocks();
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.type(screen.getByLabelText("Search events"), "blood");

      // Still rendered, so the feature does not appear to vanish — but inert,
      // because a drop between two visible rows is ambiguous when rows are
      // hidden between them.
      const handles = screen.getAllByRole("button", {
        name: /Reordering unavailable/,
      });
      expect(handles.length).toBeGreaterThan(0);
      expect(handles[0]).toHaveAttribute("aria-disabled", "true");
      expect(
        screen.getByText(
          "Clear the search and participant filter to reorder events.",
        ),
      ).toBeInTheDocument();
    });

    it("moves an event with the keyboard and sends the anchor it landed after", async () => {
      const { moveEvent, reexecuteEvents } = setupMocks();
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      const handle = screen.getAllByRole("button", { name: /^Reorder / })[0];
      handle.focus();
      await user.keyboard("{ArrowDown}");

      // event-1 moved down one, so it now follows event-2.
      expect(moveEvent).toHaveBeenCalledWith({
        eventId: "event-1",
        afterEventId: "event-2",
      });
      await waitFor(() =>
        expect(reexecuteEvents).toHaveBeenCalledWith({
          requestPolicy: "network-only",
        }),
      );
    });

    it("sends rapid moves one at a time and refetches once they have all landed", async () => {
      let resolveFirst: (value: unknown) => void = () => {};
      const moveEvent = vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveFirst = resolve;
            }),
        )
        .mockResolvedValue({ data: { moveEvent: { id: "event-1" } } });
      const { reexecuteEvents } = setupMocks({ moveEvent });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      const handle = screen.getAllByRole("button", { name: /^Reorder / })[0];
      handle.focus();
      // Down, then back up: the second is computed from the first's result.
      await user.keyboard("{ArrowDown}");
      await user.keyboard("{ArrowUp}");

      // The second move waits for the first rather than racing it.
      expect(moveEvent).toHaveBeenCalledTimes(1);
      expect(reexecuteEvents).not.toHaveBeenCalled();

      resolveFirst({ data: { moveEvent: { id: "event-1" } } });

      await waitFor(() => expect(moveEvent).toHaveBeenCalledTimes(2));
      expect(moveEvent).toHaveBeenLastCalledWith({
        eventId: "event-1",
        afterEventId: null,
      });
      await waitFor(() => expect(reexecuteEvents).toHaveBeenCalledTimes(1));
    });

    it("still sends a move queued behind one that fails, and keeps the failure on screen", async () => {
      let resolveFirst: (value: unknown) => void = () => {};
      const moveEvent = vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveFirst = resolve;
            }),
        )
        .mockResolvedValue({ data: { moveEvent: { id: "event-1" } } });
      setupMocks({ moveEvent });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      const handle = screen.getAllByRole("button", { name: /^Reorder / })[0];
      handle.focus();
      await user.keyboard("{ArrowDown}");
      await user.keyboard("{ArrowUp}");

      resolveFirst({
        data: null,
        error: { message: "Event not found.", graphQLErrors: [] },
      });

      await waitFor(() => expect(moveEvent).toHaveBeenCalledTimes(2));
      expect(await screen.findByText("Event not found.")).toBeInTheDocument();
    });

    it("announces where a keyboard move put the row", async () => {
      setupMocks();
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      const handle = screen.getAllByRole("button", { name: /^Reorder / })[0];
      handle.focus();
      await user.keyboard("{ArrowDown}");

      expect(screen.getByText("Moved to position 2 of 2")).toBeInTheDocument();
    });

    it("sends a null anchor when a row moves to the front", async () => {
      const { moveEvent } = setupMocks();
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      const handle = screen.getAllByRole("button", { name: /^Reorder / })[1];
      handle.focus();
      await user.keyboard("{ArrowUp}");

      expect(moveEvent).toHaveBeenCalledWith({
        eventId: "event-2",
        afterEventId: null,
      });
    });
  });

  it("opens the details window when a title is clicked", async () => {
    setupMocks();
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Coterie forms an uneasy alliance" }),
    );

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "event:event-1",
        title: "Coterie forms an uneasy alliance",
      }),
    );
  });

  it("opens the details window for a Player too", async () => {
    setupMocks({ members: playerMembers });
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Coterie forms an uneasy alliance" }),
    );

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "event:event-1" }),
    );
  });

  it("badges an event that only the Storyteller can see", () => {
    setupMocks();
    setupDesktopWindows();
    renderWindow();

    // Only the hidden one is marked — a PUBLIC event carries no badge, so the
    // marker means "the table cannot read this" rather than decorating rows.
    expect(screen.getAllByText("Storyteller only")).toHaveLength(1);
  });

  it("shows create/edit/delete controls for an Owner", () => {
    setupMocks();
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.getByRole("button", { name: "New event" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Edit / })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: /^Delete / })).toHaveLength(2);
  });

  it("hides write controls for a Player (read-only)", () => {
    setupMocks({ members: playerMembers });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.getByText("Coterie forms an uneasy alliance"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "New event" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Edit / }),
    ).not.toBeInTheDocument();
  });

  it("filters events by search text", async () => {
    setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.type(screen.getByLabelText("Search events"), "blood debt");

    expect(
      screen.queryByText("Coterie forms an uneasy alliance"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Blood debt struck with the Prince"),
    ).toBeInTheDocument();
  });

  it("filters events by participant", async () => {
    setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    const picker = screen.getByLabelText("Filter by participant");
    await user.click(picker);
    await user.type(picker, "Sister Agnes");
    await user.click(screen.getByRole("option", { name: "Sister Agnes" }));

    expect(
      screen.queryByText("Coterie forms an uneasy alliance"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Blood debt struck with the Prince"),
    ).toBeInTheDocument();
  });

  it("shows an empty state when there are no events", () => {
    setupMocks({ eventList: [] });
    setupDesktopWindows();
    renderWindow();

    expect(screen.getByText("No events yet.")).toBeInTheDocument();
  });

  it("says the filters matched nothing rather than that there are no events", async () => {
    setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.type(screen.getByLabelText("Search events"), "zzz");

    expect(
      screen.getByText("No events match these filters."),
    ).toBeInTheDocument();
    expect(screen.queryByText("No events yet.")).not.toBeInTheDocument();
  });

  it("opens a create window when + New event is clicked", async () => {
    setupMocks();
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("button", { name: "New event" }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "event-form:new", title: "New Event" }),
    );
  });

  it("opens an edit window when Edit is clicked", async () => {
    setupMocks();
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getAllByRole("button", { name: /^Edit / })[0]);

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "event-form:event-1",
        title: "Edit: Coterie forms an uneasy alliance",
      }),
    );
  });

  it("deletes an event after confirming and refetches", async () => {
    const { deleteEvent, reexecuteEvents } = setupMocks();
    const { closeWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getAllByRole("button", { name: /^Delete / })[0]);
    await user.click(screen.getByRole("button", { name: /^Confirm delete/ }));

    expect(deleteEvent).toHaveBeenCalledWith({ id: "event-1" });
    expect(closeWindow).toHaveBeenCalledWith("event-form:event-1");
    expect(reexecuteEvents).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("reports its loading state and a network-only refresh to the window chrome", () => {
    const { reexecuteEvents } = setupMocks();
    setupDesktopWindows();
    const chromeApi = renderWindow();

    expect(chromeApi.setLoading).toHaveBeenCalledWith(false);
    const registered = chromeApi.setOnRefresh.mock.calls.at(-1)?.[0]() as
      (() => void) | undefined;
    registered?.();

    expect(reexecuteEvents).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("stays up, and offers a retry, when only a refresh failed", async () => {
    setupMocks();
    setupDesktopWindows();
    const reexecute = failRefresh(EventsDocument);
    renderWindow();

    expect(
      screen.getByText("Coterie forms an uneasy alliance"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/couldn't refresh the timeline/i),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: "network-only" });
  });
});
