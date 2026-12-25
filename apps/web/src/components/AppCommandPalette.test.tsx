import { useState } from "react";
import type { ReactNode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useQuery } from "urql";

import { failQuery } from "../lib/failQueryStub";
import { AppCommandPalette } from "./AppCommandPalette";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import type { OpenWindowRequest } from "../lib/DesktopWindowsContext";
import {
  EntitiesDocument,
  NotesDocument,
  SearchCampaignDocument,
  SessionsDocument,
} from "../gql/graphql";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";
import { SearchQueryContext } from "../lib/SearchQueryContext";
import { formatDate } from "../lib/timestamps";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn() };
});

vi.mock("../lib/DesktopWindowsContext", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/DesktopWindowsContext")>();
  return { ...actual, useDesktopWindows: vi.fn() };
});

// The page owns this state in the app (CampaignDesktopPage, beside the chat
// feed and map focus contexts); tests only need a working channel.
function SearchQueryProvider({ children }: { children: ReactNode }) {
  const [query, setQuery] = useState("");
  return (
    <SearchQueryContext.Provider value={{ query, setQuery }}>
      {children}
    </SearchQueryContext.Provider>
  );
}

const ENTITIES = [
  {
    id: "e-1",
    name: "Carlos Mendoza",
    type: "Character",
    description: "A Glassmaker regent",
    visibility: "PUBLIC",
  },
  {
    id: "e-2",
    name: "Downtown",
    type: "Location",
    description: null,
    visibility: "PUBLIC",
  },
];

const NOTES = [
  {
    id: "n-1",
    campaignId: "camp-1",
    authorId: "user-1",
    title: "Council Meeting",
    content: "The council gathered to discuss the breach.",
    visibility: "SHARED",
    recipientIds: [],
    createdAt: "2024-05-12",
    updatedAt: "2024-05-12",
  },
  {
    id: "n-2",
    campaignId: "camp-1",
    authorId: "user-1",
    title: "Session 4 recap",
    // The match sits well past the first 80 characters on purpose.
    content:
      "They spent the morning combing the archive for deeds and found nothing of any use at all, then argued about it until dusk, and only afterwards did anyone try the cellar door beneath the chapel.",
    parentNoteId: "n-1",
    visibility: "SHARED",
    recipientIds: [],
    createdAt: "2024-05-13",
    updatedAt: "2024-05-13",
  },
];

const SESSIONS = [
  {
    id: "s-1",
    sessionNumber: 3,
    date: "2024-05-12",
    summary: "The Ash Company attacked downtown.",
    attendees: [],
  },
];

// searchCampaign's answer for the tests that type a query. Deliberately
// contains rows no client-side filter over the three lists above could
// produce — a timeline event and a chat message — since reaching those is
// what moving the palette onto the server bought.
const SEARCH_GROUPS = [
  {
    type: "ENTITY",
    hasMore: false,
    hits: [
      {
        id: "e-1",
        type: "ENTITY",
        title: "Carlos Mendoza",
        subtitle: "Character",
        rank: 1,
        updatedAt: "2024-05-12T00:00:00.000Z",
        author: null,
        snippet: [{ text: "A Glassmaker regent", matched: false }],
      },
    ],
  },
  {
    type: "NOTE",
    hasMore: false,
    hits: [
      {
        id: "n-2",
        type: "NOTE",
        title: "Session 4 recap",
        subtitle: null,
        rank: 0.4,
        updatedAt: "2024-05-13T00:00:00.000Z",
        author: null,
        snippet: [
          { text: "anyone try the ", matched: false },
          { text: "cellar", matched: true },
          { text: " door beneath the chapel", matched: false },
        ],
      },
    ],
  },
  {
    type: "EVENT",
    hasMore: false,
    hits: [
      {
        id: "ev-1",
        type: "EVENT",
        title: "The cellar door opens",
        subtitle: "Day 14",
        rank: 1,
        updatedAt: "2024-05-14T00:00:00.000Z",
        author: null,
        snippet: [{ text: "Something came up the stairs.", matched: false }],
      },
    ],
  },
  {
    type: "SESSION",
    hasMore: false,
    hits: [],
  },
  {
    type: "CHAT_MESSAGE",
    hasMore: false,
    hits: [
      {
        id: "c-1",
        type: "CHAT_MESSAGE",
        // Null, as the server sends for chat — the author stands in.
        title: null,
        subtitle: null,
        rank: 1,
        updatedAt: "2024-05-15T00:00:00.000Z",
        author: {
          userId: "user-2",
          user: { id: "user-2", displayName: "Nadia" },
        },
        snippet: [{ text: "who opened the cellar?", matched: false }],
      },
    ],
  },
];

// The palette needs SearchQueryContext for the "see all results" handoff.
function renderPalette(props: {
  campaignId: string;
  role?: "OWNER" | "PLAYER" | "OBSERVER" | "STORYTELLER" | "CO_STORYTELLER";
  onStartToggle?: () => void;
  disabledWindows?: string[];
  canShow?: (id: string) => boolean;
}) {
  return render(
    <SearchQueryProvider>
      <AppCommandPalette {...props} />
    </SearchQueryProvider>,
  );
}

function setupQueries({
  searchGroups = SEARCH_GROUPS,
  sessions = SESSIONS as unknown[],
} = {}) {
  vi.mocked(useQuery).mockImplementation(((args: {
    query: unknown;
    variables?: { query?: string };
  }) => {
    if (args.query === SearchCampaignDocument) {
      return [
        {
          data: {
            searchCampaign: {
              // The server echoes the query it ran; the palette only shows an
              // answer to the term currently typed.
              query: args.variables?.query ?? "",
              totalCount: 3,
              groups: searchGroups,
            },
          },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === EntitiesDocument) {
      return [
        { data: { entities: ENTITIES }, fetching: false, stale: false },
        vi.fn(),
      ];
    }
    if (args.query === NotesDocument) {
      return [
        { data: { notes: NOTES }, fetching: false, stale: false },
        vi.fn(),
      ];
    }
    if (args.query === SessionsDocument) {
      return [{ data: { sessions }, fetching: false, stale: false }, vi.fn()];
    }
    throw new Error("Unexpected query in test");
  }) as never);
}

function setupDesktopWindows({
  recentIds = [] as string[],
  layout = {} as Record<string, { hidden: boolean }>,
} = {}) {
  const toggle = vi.fn();
  const openWindow = vi.fn();
  const minimize = vi.fn();
  const restoreWindow = vi.fn();
  vi.mocked(useDesktopWindows).mockReturnValue(
    createDesktopWindowsStub({
      layout: layout as never,
      toggle,
      openWindow,
      minimize,
      restoreWindow,
      recentIds,
    }),
  );
  return { toggle, openWindow, minimize, restoreWindow };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("AppCommandPalette", () => {
  it("is closed until Cmd+K/Ctrl+K is pressed", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.keyboard("{Meta>}k{/Meta}");

    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("starts empty again after being closed with the shortcut", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.keyboard("ritual");
    await user.keyboard("{Meta>}k{/Meta}");
    await user.keyboard("{Meta>}k{/Meta}");

    expect(screen.getByRole("combobox")).toHaveValue("");
  });

  // A held ⌘K auto-repeats; toggling on each repeat flickered the palette
  // open and shut at the key-repeat rate.
  it("ignores an auto-repeated Cmd+K", () => {
    setupQueries();
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    fireEvent.keyDown(window, { key: "k", metaKey: true, repeat: true });
    fireEvent.keyDown(window, { key: "k", metaKey: true, repeat: true });

    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  // A native <dialog> (a confirm, the image cropper) owns the keyboard; the
  // palette must not stack itself on top of it.
  it("does not open while a native dialog is open", () => {
    setupQueries();
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.appendChild(dialog);

    try {
      const event = new KeyboardEvent("keydown", {
        key: "k",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      window.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(false);
      expect(
        screen.queryByRole("dialog", { name: "Command palette" }),
      ).not.toBeInTheDocument();
    } finally {
      dialog.remove();
    }
  });

  it("closes on Escape", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Control>}k{/Control}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows entities, notes, and sessions as results", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");

    expect(screen.getByText("Carlos Mendoza")).toBeInTheDocument();
    expect(screen.getByText("Council Meeting")).toBeInTheDocument();
    expect(screen.getByText("Session 3")).toBeInTheDocument();
  });

  it("filters the browse lists client-side before the search debounce fires", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "council");

    // The instant between the keystroke and the debounce: still the fetched
    // lists, still scored locally, so the palette is never briefly empty
    // while the server is being asked.
    expect(screen.getByText("Council Meeting")).toBeInTheDocument();
    expect(screen.queryByText("Carlos Mendoza")).not.toBeInTheDocument();
  });

  it("replaces the browse lists with server results once the query settles", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "cellar");

    // A timeline event: proof the palette is reading searchCampaign and not
    // the three client-side lists, none of which contains an event at all.
    expect(
      await screen.findByText("The cellar door opens"),
    ).toBeInTheDocument();
    // Two sections the palette could not render from the three client-side
    // lists at all — there is no events query and no chat query among them.
    expect(screen.getByText("Timeline")).toBeInTheDocument();
    expect(screen.getByText("Chat")).toBeInTheDocument();
  });

  it("heads a chat result with its author, having no title to show", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "cellar");

    expect(await screen.findByText("Nadia")).toBeInTheDocument();
    expect(screen.getByText("who opened the cellar?")).toBeInTheDocument();
  });

  it("opens the window a search hit belongs to", async () => {
    const user = userEvent.setup();
    setupQueries();
    const { openWindow } = setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "cellar");

    await user.click(await screen.findByText("The cellar door opens"));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "event:ev-1",
        title: "The cellar door opens",
      }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("hands the query to Explorer from the see-all row", async () => {
    const user = userEvent.setup();
    setupQueries();
    const { restoreWindow } = setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "cellar");

    await user.click(await screen.findByText(/See all results/));

    // Explorer is the full search surface — its toolbar box reads the same
    // shared query. restoreWindow, not toggle: the row must raise an Explorer
    // that is already open, never close it.
    expect(restoreWindow).toHaveBeenCalledWith("explorer");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  describe("with features switched off", () => {
    it("leaves out notes and sessions, and New Note, when those are off", async () => {
      const user = userEvent.setup();
      setupQueries();
      setupDesktopWindows();
      renderPalette({
        campaignId: "camp-1",
        role: "OWNER",
        disabledWindows: ["notes", "sessions"],
      });

      await user.keyboard("{Meta>}k{/Meta}");

      expect(screen.getByText("Carlos Mendoza")).toBeInTheDocument();
      expect(screen.queryByText("Council Meeting")).not.toBeInTheDocument();
      expect(screen.queryByText("Session 3")).not.toBeInTheDocument();
      expect(screen.getByText("New Entity")).toBeInTheDocument();
      expect(screen.queryByText("New Note")).not.toBeInTheDocument();
    });

    it("drops search results whose window is off, and the Explorer row", async () => {
      const user = userEvent.setup();
      setupQueries();
      setupDesktopWindows();
      renderPalette({
        campaignId: "camp-1",
        role: "OWNER",
        disabledWindows: ["timeline", "chat", "explorer"],
      });

      await user.keyboard("{Meta>}k{/Meta}");
      await user.type(screen.getByRole("combobox"), "cellar");

      // Entities have no toggle, so their hits are the proof results arrived.
      expect(
        await screen.findByText("A Glassmaker regent"),
      ).toBeInTheDocument();
      expect(
        screen.queryByText("The cellar door opens"),
      ).not.toBeInTheDocument();
      expect(screen.queryByText("Chat")).not.toBeInTheDocument();
      expect(screen.queryByText(/See all results/)).not.toBeInTheDocument();
    });
  });

  it("keeps the command sections above the search results", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    // "note" so the New Note action matches: actions that don't match a
    // typed query are left out entirely.
    await user.type(screen.getByRole("combobox"), "note");

    await screen.findByText("The cellar door opens");

    // A query matching thirty notes must not push "New Note" off the bottom.
    const rendered = screen.getByRole("listbox").textContent ?? "";
    expect(rendered.indexOf("Actions")).toBeGreaterThanOrEqual(0);
    expect(rendered.indexOf("Actions")).toBeLessThan(
      rendered.indexOf("Timeline"),
    );
  });

  // Typing an NPC's name and pressing Enter used to open the New Entity form:
  // the actions were clamped to a score of 0 on a miss, so they always led
  // the list, and Enter's best-match fallback committed the first row.
  it("leaves out actions that don't match, and Enter opens the best hit", async () => {
    const user = userEvent.setup();
    setupQueries();
    const { openWindow } = setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "carlos");
    await screen.findByText("Carlos Mendoza");

    expect(screen.queryByText("New Entity")).not.toBeInTheDocument();
    expect(screen.queryByText("New Note")).not.toBeInTheDocument();

    // Not "See all results" either, which sits above the hits but is a way
    // out of the palette rather than a match.
    await user.keyboard("{Enter}");

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "entity:e-1" }),
    );
  });

  it("Enter opens the top hit rather than a shortcut whose name the query is inside", async () => {
    const user = userEvent.setup();
    const closeWard = [
      {
        type: "ENTITY",
        hasMore: false,
        hits: [
          {
            id: "e-9",
            type: "ENTITY",
            title: "Close Ward",
            subtitle: "Location",
            rank: 1,
            updatedAt: "2024-05-12T00:00:00.000Z",
            author: null,
            snippet: [],
          },
        ],
      },
    ];
    setupQueries({ searchGroups: closeWard });
    const { openWindow } = setupDesktopWindows({
      layout: { notes: { hidden: false, minimized: false, z: 1 } } as never,
    });
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "close");
    await screen.findByText("Close Ward");
    // The shortcut is still offered as a row...
    expect(
      screen.getByRole("option", { name: /Close the window/ }),
    ).toBeInTheDocument();

    // ...but Enter with nothing highlighted goes to the content.
    await user.keyboard("{Enter}");

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "entity:e-9" }),
    );
  });

  // Only an exactly-typed command used to keep Enter, so "new ent" opened
  // whatever content matched instead of the command being typed.
  it("Enter runs a command whose label the query is a prefix of, over a weaker content match", async () => {
    const user = userEvent.setup();
    setupQueries({
      searchGroups: [
        {
          type: "ENTITY",
          hasMore: false,
          hits: [
            {
              id: "e-7",
              type: "ENTITY",
              title: "The new entrance",
              subtitle: "Location",
              rank: 1,
              updatedAt: "2024-05-12T00:00:00.000Z",
              author: null,
              snippet: [],
            },
          ],
        },
      ],
    });
    const { openWindow } = setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "new ent");
    await screen.findByText("The new entrance");

    await user.keyboard("{Enter}");

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "entity-form:new" }),
    );
  });

  // A session's date is a calendar day stored as UTC midnight. Shown raw it
  // was an ISO string; formatted from the full timestamp it would read as the
  // previous day west of UTC. Both surfaces hand formatDate the bare day.
  it("formats a summary-less session's date as a calendar day", async () => {
    const user = userEvent.setup();
    setupQueries({
      sessions: [
        {
          id: "s-2",
          sessionNumber: 4,
          date: "2024-05-12T00:00:00.000Z",
          summary: null,
          attendees: [],
        },
      ],
    });
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");

    expect(screen.getByText(formatDate("2024-05-12"))).toBeInTheDocument();
    expect(
      screen.queryByText("2024-05-12T00:00:00.000Z"),
    ).not.toBeInTheDocument();
  });

  it("formats a session search hit's date subtitle, leaving other subtitles as-is", async () => {
    const user = userEvent.setup();
    setupQueries({
      searchGroups: [
        {
          type: "EVENT",
          hasMore: false,
          hits: [
            {
              id: "ev-9",
              type: "EVENT",
              title: "The lantern parade",
              subtitle: "2024-05-12",
              rank: 1,
              updatedAt: "2024-05-12T00:00:00.000Z",
              author: null,
              snippet: [],
            },
          ],
        },
        {
          type: "SESSION",
          hasMore: false,
          hits: [
            {
              id: "s-9",
              type: "SESSION",
              title: "Session 9",
              subtitle: "2024-05-12",
              rank: 1,
              updatedAt: "2024-05-12T00:00:00.000Z",
              author: null,
              snippet: [],
            },
          ],
        },
      ],
    });
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "lantern");
    await screen.findByText("Session 9");

    expect(screen.getByText(formatDate("2024-05-12"))).toBeInTheDocument();
    // An event's subtitle is its free-text in-fiction label, never reformatted.
    expect(screen.getByText("2024-05-12")).toBeInTheDocument();
  });

  it("keeps the browse lists up until the server's answer arrives", async () => {
    const user = userEvent.setup();
    setupQueries();
    // The search query has not answered yet.
    const base = vi.mocked(useQuery).getMockImplementation()!;
    vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) =>
      args.query === SearchCampaignDocument
        ? [{ data: undefined, fetching: true, stale: false }, vi.fn()]
        : base(args as never)) as never);
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "carlos");

    // Past the debounce, still showing the client-side match.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.getByText("Carlos Mendoza")).toBeInTheDocument();
  });

  it("says so when the search fails, rather than looking like few matches", async () => {
    const user = userEvent.setup();
    setupQueries();
    failQuery(SearchCampaignDocument);
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "carlos");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't search the campaign. Couldn't reach the server.",
    );
    expect(screen.getByText("Carlos Mendoza")).toBeInTheDocument();
  });

  it("opens an entity's window when an entity result is selected", async () => {
    const user = userEvent.setup();
    setupQueries();
    const { openWindow } = setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.click(screen.getByText("Carlos Mendoza"));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "entity:e-1", title: "Carlos Mendoza" }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a Recent section for previously-opened entities", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows({ recentIds: ["e-1"] });
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");

    // "Carlos Mendoza" now appears twice — once under Recent, once under
    // Entities — since recentIds and the full entity list overlap.
    expect(screen.getAllByText("Carlos Mendoza")).toHaveLength(2);
  });

  it("opens the entity's window from the Recent section (distinct item id from the Entities section)", async () => {
    const user = userEvent.setup();
    setupQueries();
    const { openWindow } = setupDesktopWindows({ recentIds: ["e-1"] });
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    const [recentResult] = screen.getAllByText("Carlos Mendoza");
    await user.click(recentResult);

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "entity:e-1", title: "Carlos Mendoza" }),
    );
  });

  it("does not show a Recent section when nothing has been opened yet", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows({ recentIds: [] });
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");

    expect(screen.getAllByText("Carlos Mendoza")).toHaveLength(1);
  });

  it("opens the note itself when a note result is selected", async () => {
    const user = userEvent.setup();
    setupQueries();
    const { openWindow, toggle } = setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.click(screen.getByText("Council Meeting"));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "note:n-1", title: "Council Meeting" }),
    );
    // Landing on the note is the point — the Notes app is not what was asked
    // for.
    expect(toggle).not.toHaveBeenCalledWith("notes");
  });

  it("matches a phrase buried deep in a note body and shows it in context", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    // Well past the 80-character preview the sublabel used to be scored
    // against, and in a child note, which the old noteRoots query never
    // returned at all.
    await user.type(screen.getByRole("combobox"), "cellar");

    // Waits for the debounce: until it fires this is still the browse list,
    // whose preview is the head of the note.
    expect(
      await screen.findByText(/cellar door beneath the chapel/),
    ).toBeInTheDocument();
    expect(screen.getByText("Session 4 recap")).toBeInTheDocument();
    // The sublabel is the server's excerpt, centred on the match by
    // ts_headline — not the head of the note, which would show nothing of why
    // it matched.
    const snippet = screen.getByText(/cellar door beneath the chapel/);
    expect(snippet.textContent).not.toContain("combing the archive");
  });

  it("shows and raises the Sessions window when a session result is selected", async () => {
    const user = userEvent.setup();
    setupQueries();
    const { toggle, restoreWindow } = setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.click(screen.getByText("Session 3"));

    // Never toggle: that hid a Sessions window that was already open.
    expect(restoreWindow).toHaveBeenCalledWith("sessions");
    expect(toggle).not.toHaveBeenCalled();
  });

  it("shows New Entity/New Note actions for a writer and opens the create-entity window", async () => {
    const user = userEvent.setup();
    setupQueries();
    const { openWindow } = setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    expect(
      screen.getByRole("option", { name: /^New Entity/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: /^New Note/ }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("option", { name: /^New Entity/ }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "entity-form:new", title: "New Entity" }),
    );
    // The palette itself closes on commit.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens the create-note window when New Note is selected, then the note itself on save", async () => {
    const user = userEvent.setup();
    setupQueries();
    const { openWindow } = setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.click(screen.getByRole("option", { name: /^New Note/ }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "note-form:new", title: "New Note" }),
    );

    // Saving used to open the Notes app so the new note would turn up in its
    // list. That app is gone, and landing on the note is the better answer
    // anyway — the same thing creating an entity does.
    const request = openWindow.mock.calls[0][0] as OpenWindowRequest;
    const element = request.render() as {
      props: { onSaved: (note: { id: string; title: string }) => void };
    };
    element.props.onSaved({ id: "note-9", title: "Ambush at the docks" });

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "note:note-9",
        title: "Ambush at the docks",
      }),
    );
  });

  // The palette is where someone hunting "how do I minimize" actually looks,
  // so the shortcuts are rows here and not only in the Shortcuts window.
  it("lists shortcuts as searchable rows showing their keys", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "minimi");

    expect(
      screen.getByRole("option", { name: /Minimize the window/ }),
    ).toHaveTextContent("Alt");
  });

  // A row that only told you the keys would be a dead end — it runs the
  // action too, through the same dispatch the key handler uses.
  it("performs the shortcut when its row is selected", async () => {
    const user = userEvent.setup();
    setupQueries();
    const { minimize } = setupDesktopWindows({
      layout: {
        notes: { hidden: false, minimized: false, z: 1 },
      } as never,
    });
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "minimi");
    await user.click(
      screen.getByRole("option", { name: /Minimize the window/ }),
    );

    expect(minimize).toHaveBeenCalledWith("notes");
  });

  // The same filter the keyboard path gets: a layout entry the shell can't
  // draw (a switched-off feature's window) must not be the one acted on.
  it("runs a shortcut row against only the windows the shell can draw", async () => {
    const user = userEvent.setup();
    setupQueries();
    const { minimize } = setupDesktopWindows({
      layout: {
        maps: { hidden: false, minimized: false, z: 1 },
        notes: { hidden: false, minimized: false, z: 2 },
      } as never,
    });
    renderPalette({
      campaignId: "camp-1",
      role: "OWNER",
      canShow: (id) => id !== "notes",
    });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "minimi");
    await user.click(
      screen.getByRole("option", { name: /Minimize the window/ }),
    );

    expect(minimize).toHaveBeenCalledWith("maps");
    expect(minimize).not.toHaveBeenCalledWith("notes");
  });

  it("leaves out the Open chat row when chat is switched off", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    renderPalette({
      campaignId: "camp-1",
      role: "OWNER",
      disabledWindows: ["chat"],
    });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "open chat");

    expect(
      screen.queryByRole("option", { name: /Open chat/ }),
    ).not.toBeInTheDocument();
  });

  it("offers the Open chat row when chat is on", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "open chat");

    expect(
      screen.getByRole("option", { name: /Open chat/ }),
    ).toBeInTheDocument();
  });

  it("opens the Shortcuts window from the help row", async () => {
    const user = userEvent.setup();
    setupQueries();
    const { openWindow } = setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "keyboard");
    await user.click(
      screen.getByRole("option", { name: /Keyboard shortcuts/ }),
    );

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "shortcuts:main" }),
    );
  });

  // It's already open — offering to open it again is noise.
  it("leaves the palette's own binding out of the rows", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OWNER" });

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(screen.getByRole("combobox"), "command palette");

    expect(
      screen.queryByRole("option", { name: /Open the command palette/ }),
    ).not.toBeInTheDocument();
  });

  // New Note is CREATE_NOTE, which Players hold; New Entity is writer-only.
  it("offers a Player New Note but not New Entity", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "PLAYER" });

    await user.keyboard("{Meta>}k{/Meta}");

    expect(
      screen.queryByRole("option", { name: /^New Entity/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: /^New Note/ }),
    ).toBeInTheDocument();
  });

  it("hides Actions for an Observer", async () => {
    const user = userEvent.setup();
    setupQueries();
    setupDesktopWindows();
    renderPalette({ campaignId: "camp-1", role: "OBSERVER" });

    await user.keyboard("{Meta>}k{/Meta}");

    expect(
      screen.queryByRole("option", { name: /^New Entity/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: /^New Note/ }),
    ).not.toBeInTheDocument();
  });
});
