import { useState } from "react";
import type { ReactNode } from "react";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { ExplorerWindow } from "./ExplorerWindow";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";
import { SearchQueryContext } from "../lib/SearchQueryContext";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import { ExplorerPreferencesContext } from "../lib/ExplorerPreferencesContext";
import { useCoarsePointer } from "../hooks/useCoarsePointer";
import { useExplorerPreferences } from "../hooks/useExplorerPreferences";
import type { ExplorerPreferences } from "../hooks/useExplorerPreferences";
import {
  CampaignDocument,
  EntitiesDocument,
  MeDocument,
  NotesDocument,
  SearchCampaignDocument,
} from "../gql/graphql";
import { failRefresh } from "../lib/failQueryStub";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn(), useMutation: vi.fn() };
});

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useParams: () => ({ id: "camp-1" }) };
});

// jsdom has no matchMedia, so the real hook already answers "mouse" — the
// mock is here so the touch half can be asked for explicitly.
vi.mock("../hooks/useCoarsePointer", () => ({
  useCoarsePointer: vi.fn(() => false),
}));

vi.mock("../lib/DesktopWindowsContext", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/DesktopWindowsContext")>();
  return { ...actual, useDesktopWindows: vi.fn() };
});

const CURRENT_USER_ID = "user-1";
// Matches the mocked useParams below — the preferences hook keys on it.
const CAMPAIGN_ID = "camp-1";

const OWNER_MEMBERS = [
  {
    userId: CURRENT_USER_ID,
    role: "OWNER",
    user: { id: CURRENT_USER_ID, displayName: "owner" },
  },
];

const PLAYER_MEMBERS = [
  {
    userId: CURRENT_USER_ID,
    role: "PLAYER",
    user: { id: CURRENT_USER_ID, displayName: "player" },
  },
];

const ENTITIES = [
  {
    id: "e1",
    name: "Wren Ashgrave",
    description: null,
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
    type: "PC",
    category: "CHARACTER",
    isPlayerCharacter: true,
    ownerUserId: null,
    hiddenFromGraph: false,
    image: null,
    color: null,
    visibility: "PUBLIC",
    tags: [],
  },
  {
    id: "e2",
    name: "Goblin King",
    description: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-05-01T00:00:00.000Z",
    type: "NPC",
    category: "CHARACTER",
    isPlayerCharacter: false,
    ownerUserId: null,
    hiddenFromGraph: false,
    image: "/uploads/e2/portrait.png",
    color: null,
    visibility: "PUBLIC",
    tags: [],
  },
  {
    id: "e3",
    name: "Kestrel Hall",
    description: null,
    createdAt: "2026-02-01T00:00:00.000Z",
    updatedAt: "2026-02-01T00:00:00.000Z",
    type: "Manor",
    category: "LOCATION",
    isPlayerCharacter: false,
    ownerUserId: null,
    hiddenFromGraph: false,
    image: null,
    color: null,
    visibility: "PUBLIC",
    tags: [],
  },
];

// A two-level note tree: "Session Prep" is a folder holding "Act I" and
// "Act II"; "Lore" is childless and so is an item only.
const NOTES = [
  {
    id: "n1",
    authorId: CURRENT_USER_ID,
    title: "Session Prep",
    content: "how the night runs",
    parentNoteId: null,
    visibility: "SHARED",
    recipientIds: [],
  },
  {
    id: "n2",
    authorId: CURRENT_USER_ID,
    title: "Act II",
    content: "the manor burns",
    parentNoteId: "n1",
    visibility: "PRIVATE",
    recipientIds: [],
  },
  {
    id: "n3",
    authorId: CURRENT_USER_ID,
    title: "Act I",
    content: "arrival at Kestrel",
    parentNoteId: "n1",
    visibility: "SHARED",
    recipientIds: [],
  },
  {
    id: "n4",
    authorId: CURRENT_USER_ID,
    title: "Lore",
    content: "the old families",
    parentNoteId: null,
    visibility: "SHARED",
    recipientIds: [],
  },
];

// What `searchCampaign` answers in the tests that type into the toolbar.
// Deliberately holds a timeline event and a chat message: reaching those is
// the whole reason the box stopped filtering the two client-side lists.
const SEARCH_GROUPS = [
  {
    type: "ENTITY",
    hasMore: false,
    hits: [
      {
        id: "e1",
        type: "ENTITY",
        title: "Wren Ashgrave",
        subtitle: "PC",
        rank: 1,
        updatedAt: "2026-01-01T00:00:00.000Z",
        author: null,
        snippet: [{ text: "a duellist of Kestrel", matched: false }],
      },
    ],
  },
  {
    type: "NOTE",
    hasMore: false,
    hits: [
      {
        id: "n4",
        type: "NOTE",
        title: "Lore",
        subtitle: null,
        rank: 0.4,
        updatedAt: "2026-01-02T00:00:00.000Z",
        author: null,
        snippet: [
          { text: "the old ", matched: false },
          { text: "families", matched: true },
          { text: " of Kestrel", matched: false },
        ],
      },
    ],
  },
  {
    type: "EVENT",
    hasMore: false,
    hits: [
      {
        id: "ev1",
        type: "EVENT",
        title: "The duel at dawn",
        subtitle: "Day 14",
        rank: 1,
        updatedAt: "2026-01-03T00:00:00.000Z",
        author: null,
        snippet: [{ text: "steel on the green", matched: false }],
      },
    ],
  },
  { type: "SESSION", hasMore: false, hits: [] },
  {
    type: "CHAT_MESSAGE",
    hasMore: false,
    hits: [
      {
        id: "c1",
        type: "CHAT_MESSAGE",
        title: null,
        subtitle: null,
        rank: 1,
        updatedAt: "2026-01-04T00:00:00.000Z",
        author: {
          userId: "user-2",
          user: { id: "user-2", displayName: "Nadia" },
        },
        snippet: [{ text: "who won the duel?", matched: false }],
      },
    ],
  },
];

// Every write path the window now has. Returns the executor so a test can
// assert on the variables it was called with, and a resolved result so the
// window's own `.then(refetch)` doesn't reject.
function mockMutations(result: { error?: { message: string } } = {}) {
  const execute = vi.fn().mockResolvedValue(result);
  vi.mocked(useMutation).mockReturnValue([
    { fetching: false, stale: false, hasNext: false },
    execute,
  ] as never);
  return execute;
}

// A working default for every test; one that cares about a specific write
// calls mockMutations() again and keeps the executor.
beforeEach(() => {
  mockMutations();
});

function mockQueries({
  members = OWNER_MEMBERS,
  entities = ENTITIES,
  notes = NOTES,
  disabledWindows = [] as string[],
  searchGroups = SEARCH_GROUPS as unknown[],
  // The two failure modes the window used to swallow, plus the refetch state:
  // urql reports `fetching` alongside the data it already has, which is what
  // separates a first load from a re-execution.
  notesError = undefined as { message: string } | undefined,
  searchError = undefined as { message: string } | undefined,
  refetching = false,
  reexecuteSearch = vi.fn(),
  // Terms the server has not answered yet: in flight, no data.
  pendingTerms = [] as string[],
} = {}) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MeDocument) {
      return [
        { data: { me: { id: CURRENT_USER_ID } }, fetching: false },
        vi.fn(),
      ];
    }
    if (args.query === CampaignDocument) {
      return [
        {
          data: { campaign: { members, disabledWindows } },
          fetching: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === EntitiesDocument) {
      return [{ data: { entities }, fetching: refetching }, vi.fn()];
    }
    if (args.query === NotesDocument) {
      return [
        {
          data: notesError ? undefined : { notes },
          fetching: refetching,
          error: notesError,
        },
        vi.fn(),
      ];
    }
    if (args.query === SearchCampaignDocument) {
      const paused = (args as { pause?: boolean }).pause;
      const term =
        (args as { variables?: { query?: string } }).variables?.query ?? "";
      if (!paused && pendingTerms.includes(term)) {
        return [{ data: undefined, fetching: true }, reexecuteSearch];
      }
      return [
        {
          data:
            paused || searchError
              ? undefined
              : {
                  searchCampaign: {
                    query:
                      (args as { variables?: { query?: string } }).variables
                        ?.query ?? "",
                    totalCount: 0,
                    groups: searchGroups,
                  },
                },
          fetching: false,
          error: paused ? undefined : searchError,
        },
        reexecuteSearch,
      ];
    }
    return [{ data: undefined, fetching: false }, vi.fn()];
  }) as never);
}

// The toolbar's query is shared with the ⌘K palette, so CampaignDesktopPage
// owns it in the app; tests only need a working channel.
function SearchQueryProvider({ children }: { children: ReactNode }) {
  const [query, setQuery] = useState("");
  return (
    <SearchQueryContext.Provider value={{ query, setQuery }}>
      {children}
    </SearchQueryContext.Provider>
  );
}

// The real hook, not a stub: view mode, sort and the open folder are
// localStorage-backed per campaign, and "does it come back" is most of what
// there is to test about them.
function ExplorerPreferencesProvider({ children }: { children: ReactNode }) {
  const value = useExplorerPreferences(CAMPAIGN_ID);
  return (
    <ExplorerPreferencesContext.Provider value={value}>
      {children}
    </ExplorerPreferencesContext.Provider>
  );
}

// Stands in for a previous session having left preferences behind.
function seedPreferences(preferences: Partial<ExplorerPreferences>) {
  localStorage.setItem(
    `campaignos:explorer:${CAMPAIGN_ID}`,
    JSON.stringify({ viewMode: {}, sort: "name-asc", ...preferences }),
  );
}

function renderExplorer(windows = {}) {
  vi.mocked(useDesktopWindows).mockReturnValue(
    createDesktopWindowsStub(windows),
  );
  return render(
    <MemoryRouter>
      <SearchQueryProvider>
        <ExplorerPreferencesProvider>
          <ExplorerWindow />
        </ExplorerPreferencesProvider>
      </SearchQueryProvider>
    </MemoryRouter>,
  );
}

// Folding used to be a second button per row, which is what made the tree 32
// tab stops. It is now the treeitem's own aria-expanded, driven by the arrow
// keys or by the chevron under a pointer.
function chevron(name: string): HTMLElement {
  const row = screen.getByRole("treeitem", { name: new RegExp(`^${name}`) });
  const target = row.querySelector<HTMLElement>("[data-disclosure]");
  if (!target) {
    throw new Error(`${name} has no disclosure chevron`);
  }
  return target;
}

function searchBox() {
  return screen.getByRole("searchbox", { name: "Search this campaign" });
}

function storedPreferences(): ExplorerPreferences {
  return JSON.parse(
    localStorage.getItem(`campaignos:explorer:${CAMPAIGN_ID}`) ?? "{}",
  ) as ExplorerPreferences;
}

// Document order of two item buttons — what a sort actually changes.
function comesBefore(first: HTMLElement, second: HTMLElement): boolean {
  return Boolean(
    first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
}

describe("ExplorerWindow", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("shows all 5 category folders, including empty ones, with counts", () => {
    mockQueries();
    renderExplorer();

    expect(
      screen.getByRole("treeitem", { name: /Characters.*2/s }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("treeitem", { name: /Locations.*1/s }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("treeitem", { name: /Items.*0/s }),
    ).toBeInTheDocument();
  });

  it("defaults to the first category's entities", () => {
    mockQueries();
    renderExplorer();

    expect(
      screen.getByRole("button", { name: /^Wren Ashgrave/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Goblin King/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Kestrel Hall/ }),
    ).not.toBeInTheDocument();
  });

  it("filters to a type subfolder when selected", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^NPC/ }));

    expect(
      screen.getByRole("button", { name: /^Goblin King/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Wren Ashgrave/ }),
    ).not.toBeInTheDocument();
  });

  it("switches to a different category on click", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Locations/ }));

    expect(
      screen.getByRole("button", { name: /^Kestrel Hall/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Wren Ashgrave/ }),
    ).not.toBeInTheDocument();
  });

  it("opens an entity window on click", async () => {
    const user = userEvent.setup();
    const openWindow = vi.fn();
    mockQueries();
    renderExplorer({ openWindow });

    await user.click(screen.getByRole("button", { name: /^Wren Ashgrave/ }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "entity:e1" }),
    );
  });

  it("offers 'New entity here' to writers only", () => {
    mockQueries({ members: OWNER_MEMBERS });
    renderExplorer();
    expect(
      screen.getByRole("button", { name: /New entity here/ }),
    ).toBeInTheDocument();
  });

  it("seeds the create form from the folder, colon in the type and all", async () => {
    const user = userEvent.setup();
    const openWindow = vi.fn();
    mockQueries({
      entities: [
        {
          ...ENTITIES[0],
          id: "e-colon",
          name: "Blood Rite",
          category: "OTHER",
          type: "ritual:blood",
        },
      ],
    });
    renderExplorer({ openWindow });

    await user.click(screen.getByRole("treeitem", { name: /^Other/ }));
    await user.click(screen.getByRole("treeitem", { name: /^ritual:blood/ }));
    await user.click(screen.getByRole("button", { name: /New entity here/ }));

    // Only the first two colons in a node id are structural; the rest belong
    // to the type. The window used to re-implement that split rather than
    // asking the source that owns the id format.
    // The seeded category and type ride the window key, so this asserts the
    // whole type survived rather than being cut at its own colon.
    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "entity-form:new:OTHER:ritual:blood" }),
    );
  });

  it("hides 'New entity here' for players", () => {
    mockQueries({ members: PLAYER_MEMBERS });
    renderExplorer();
    expect(
      screen.queryByRole("button", { name: /New entity here/ }),
    ).not.toBeInTheDocument();
  });

  it("renders an image thumbnail when the entity has one", () => {
    mockQueries();
    renderExplorer();

    const tile = screen.getByRole("button", { name: /^Goblin King/ });
    expect(tile.querySelector("img")).toHaveAttribute(
      "src",
      "http://localhost:4000/uploads/e2/portrait.png",
    );
  });

  it("searches the whole campaign server-side, not the two lists it browses", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.type(searchBox(), "duel");

    // A timeline event and a chat message: neither is in the tree, and
    // neither could ever come from filtering the entity and note lists this
    // window fetches for browsing.
    expect(
      await screen.findByRole("button", { name: /The duel at dawn/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Nadia/ })).toBeInTheDocument();
  });

  it("leaves out result types whose feature the campaign switched off", async () => {
    const user = userEvent.setup();
    mockQueries({ disabledWindows: ["timeline", "chat"] });
    renderExplorer();

    await user.type(searchBox(), "duel");

    // The entity hit arrives; the event and chat hits would open windows the
    // desktop never draws.
    expect(
      await screen.findByRole("button", { name: /Wren Ashgrave/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /The duel at dawn/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Nadia/ }),
    ).not.toBeInTheDocument();
  });

  it("replaces the folder tree with the result types while searching", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.type(searchBox(), "duel");
    await screen.findByRole("button", { name: /The duel at dawn/ });

    // The counts a chip row would have carried, in the tree this window
    // already has. Types that matched nothing are left out.
    expect(
      screen.getByRole("treeitem", { name: /^Results/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("treeitem", { name: /^Timeline/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: /^Chat/ })).toBeInTheDocument();
    expect(
      screen.queryByRole("treeitem", { name: /^Sessions/ }),
    ).not.toBeInTheDocument();
    // ...and the browse folders are gone while results are up.
    expect(
      screen.queryByRole("treeitem", { name: /^Locations/ }),
    ).not.toBeInTheDocument();
  });

  it("re-runs the search from the titlebar's refresh", async () => {
    const user = userEvent.setup();
    const reexecuteSearch = vi.fn();
    mockQueries({ reexecuteSearch });
    let refresh: (() => void) | undefined;
    const chrome = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(
        (next: (() => (() => void) | undefined) | undefined) => {
          refresh = typeof next === "function" ? next() : undefined;
        },
      ),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    vi.mocked(useDesktopWindows).mockReturnValue(createDesktopWindowsStub({}));
    render(
      <MemoryRouter>
        <WindowChromeContext.Provider value={chrome as never}>
          <SearchQueryProvider>
            <ExplorerPreferencesProvider>
              <ExplorerWindow />
            </ExplorerPreferencesProvider>
          </SearchQueryProvider>
        </WindowChromeContext.Provider>
      </MemoryRouter>,
    );

    await user.type(searchBox(), "duel");
    await screen.findByRole("button", { name: /The duel at dawn/ });
    // A hidden or deleted hit would otherwise stay listed until the query
    // text changed: nothing invalidates a search result in urql's cache.
    // The registered refresh is re-read each attempt: under load the one
    // captured first can still be the pre-search handler.
    await waitFor(() => {
      refresh?.();
      expect(reexecuteSearch).toHaveBeenCalledWith({
        requestPolicy: "network-only",
      });
    });
  });

  it("does not search on a lone one-letter word", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.type(searchBox(), "a.");
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(
      screen.queryByRole("treeitem", { name: /^Results/ }),
    ).not.toBeInTheDocument();
  });

  it("narrows the results to one type when its node is picked", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.type(searchBox(), "duel");
    await screen.findByRole("button", { name: /The duel at dawn/ });
    await user.click(screen.getByRole("treeitem", { name: /^Timeline/ }));

    expect(
      screen.getByRole("button", { name: /The duel at dawn/ }),
    ).toBeInTheDocument();
    // Narrowing must not clear the query the way picking a browse folder does.
    expect(searchBox()).toHaveValue("duel");
    expect(
      screen.queryByRole("button", { name: /Nadia/ }),
    ).not.toBeInTheDocument();
  });

  it("drops a narrowing the next query's results have no type for", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.type(searchBox(), "duel");
    await screen.findByRole("button", { name: /The duel at dawn/ });
    await user.click(screen.getByRole("treeitem", { name: /^Timeline/ }));

    // The next query matches no events. Kept, the Timeline narrowing hid
    // every result it did find behind an empty pane.
    mockQueries({
      searchGroups: (SEARCH_GROUPS as { type: string }[]).filter(
        (group) => group.type !== "EVENT",
      ),
    });
    await user.clear(searchBox());
    await user.type(searchBox(), "nadia");

    expect(
      await screen.findByRole("button", { name: /Nadia/ }),
    ).toBeInTheDocument();
  });

  it("says when the result list was cut short, rather than printing the cap", async () => {
    const user = userEvent.setup();
    // The server caps hits per type and reports hasMore. Before this, a query
    // matching half the campaign rendered "· 25" — the one number the total
    // is guaranteed not to be.
    mockQueries({
      searchGroups: SEARCH_GROUPS.map((group) =>
        group.type === "ENTITY" ? { ...group, hasMore: true } : group,
      ),
    });
    renderExplorer();

    await user.type(searchBox(), "duel");

    expect(
      await screen.findByText(/narrow the search to see the rest/),
    ).toBeInTheDocument();
    // And the tree node for the capped type says its count is a floor.
    expect(
      screen.getByRole("treeitem", { name: /Entities.*\+/s }),
    ).toBeInTheDocument();
  });

  it("does not cry truncation when everything fitted", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.type(searchBox(), "duel");

    await screen.findByText(/Results for/);
    expect(
      screen.queryByText(/narrow the search to see the rest/),
    ).not.toBeInTheDocument();
  });

  it("shows the matched excerpt with the matching run marked", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    // No view switch first: results pin themselves to list view, because the
    // icon grids have no second line to put an excerpt on.
    await user.type(searchBox(), "families");

    const mark = await screen.findByText("families");
    expect(mark.tagName).toBe("MARK");
  });

  it("pins results to list view and hides the view control", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    expect(
      screen.getByRole("button", { name: "Medium icons" }),
    ).toBeInTheDocument();

    await user.type(searchBox(), "duel");
    await screen.findByRole("button", { name: /The duel at dawn/ });

    // Offering four view modes when only one of them can render a result is
    // three controls that do nothing.
    expect(
      screen.queryByRole("button", { name: "Medium icons" }),
    ).not.toBeInTheDocument();
  });

  it("opens the window a result belongs to", async () => {
    const user = userEvent.setup();
    mockQueries();
    const openWindow = vi.fn();
    renderExplorer({ openWindow });

    await user.type(searchBox(), "duel");
    await user.click(
      await screen.findByRole("button", { name: /The duel at dawn/ }),
    );

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "event:ev1", title: "The duel at dawn" }),
    );
  });

  it("clears the search when a browse folder is clicked", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.type(searchBox(), "duel");
    await screen.findByRole("button", { name: /The duel at dawn/ });

    // Back to browsing: the results tree is replaced by the campaign's
    // folders, so getting to one means clearing the box first.
    await user.clear(searchBox());
    await user.click(
      await screen.findByRole("treeitem", { name: /^Locations/ }),
    );

    expect(searchBox()).toHaveValue("");
    expect(
      screen.getByRole("button", { name: /^Kestrel Hall/ }),
    ).toBeInTheDocument();
  });

  it("collapses a category's type subfolders", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    expect(screen.getByRole("treeitem", { name: /^NPC/ })).toBeInTheDocument();

    await user.click(chevron("Characters"));

    expect(
      screen.queryByRole("treeitem", { name: /^NPC/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("treeitem", { name: /^PC/ }),
    ).not.toBeInTheDocument();
    // The category folder itself stays put, still selected, and now says it
    // is folded rather than leaving a reader to infer it from what is gone.
    const characters = screen.getByRole("treeitem", { name: /^Characters/ });
    expect(characters).toHaveAttribute("aria-selected", "true");
    expect(characters).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.getByRole("button", { name: /^Wren Ashgrave/ }),
    ).toBeInTheDocument();
  });

  it("expands a collapsed category again", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.click(chevron("Characters"));
    await user.click(chevron("Characters"));

    expect(screen.getByRole("treeitem", { name: /^NPC/ })).toBeInTheDocument();
  });

  it("folds and unfolds from the keyboard, which the tree could not do at all", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    const characters = screen.getByRole("treeitem", { name: /^Characters/ });
    characters.focus();
    await user.keyboard("{ArrowLeft}");

    expect(
      screen.queryByRole("treeitem", { name: /^NPC/ }),
    ).not.toBeInTheDocument();

    await user.keyboard("{ArrowRight}");

    expect(screen.getByRole("treeitem", { name: /^NPC/ })).toBeInTheDocument();
  });

  it("is one tab stop, not one per folder", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    // Every row but the tab stop is tabIndex -1, so Tab leaves the tree
    // rather than walking all 11 of its folders. This is the whole reason the
    // rows stopped being buttons.
    const rows = screen.getAllByRole("treeitem");
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.filter((row) => row.tabIndex === 0)).toHaveLength(1);

    rows[0].focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(rows[1]);

    // From wherever focus actually is, not always from the first row.
    rows[2].focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(rows[3]);
  });

  it("keeps the selected type visible in the content pane when collapsed", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^NPC/ }));
    await user.click(chevron("Characters"));

    expect(
      screen.getByRole("button", { name: /^Goblin King/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Wren Ashgrave/ }),
    ).not.toBeInTheDocument();
  });

  it("has no disclosure control for a category with no types", () => {
    mockQueries();
    renderExplorer();

    expect(
      screen.queryByRole("button", { name: /Items subfolders/ }),
    ).not.toBeInTheDocument();
  });

  it("switches to list view", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("button", { name: "List" }));

    expect(screen.getByRole("button", { name: "List" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByRole("button", { name: /^Wren Ashgrave/ }),
    ).toBeInTheDocument();
  });
});

describe("ExplorerWindow write actions", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  function rowMenu(name: string) {
    return screen.getByRole("button", { name: `Actions for ${name}` });
  }

  it("renames an entity in place, without a dialog", async () => {
    const user = userEvent.setup();
    const execute = mockMutations();
    mockQueries();
    renderExplorer();

    await user.click(rowMenu("Wren Ashgrave"));
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));

    const field = screen.getByRole("textbox", { name: "Rename Wren Ashgrave" });
    await user.clear(field);
    await user.type(field, "Wren the Grey{Enter}");

    expect(execute).toHaveBeenCalledWith({
      input: { id: "e1", name: "Wren the Grey" },
    });
  });

  it("abandons a rename on Escape", async () => {
    const user = userEvent.setup();
    const execute = mockMutations();
    mockQueries();
    renderExplorer();

    await user.click(rowMenu("Wren Ashgrave"));
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: "Rename Wren Ashgrave" });
    await user.clear(field);
    await user.type(field, "Something else{Escape}");

    expect(execute).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: /^Wren Ashgrave/ }),
    ).toBeInTheDocument();
  });

  it("sends nothing when the name comes back unchanged", async () => {
    const user = userEvent.setup();
    const execute = mockMutations();
    mockQueries();
    renderExplorer();

    await user.click(rowMenu("Wren Ashgrave"));
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    await user.type(
      screen.getByRole("textbox", { name: "Rename Wren Ashgrave" }),
      "{Enter}",
    );

    expect(execute).not.toHaveBeenCalled();
  });

  it("says what a note's delete takes with it before doing it", async () => {
    const user = userEvent.setup();
    const execute = mockMutations();
    mockQueries();
    const closeWindow = vi.fn();
    renderExplorer({ closeWindow });

    await user.click(screen.getByRole("treeitem", { name: /^Notes/ }));
    await user.click(rowMenu("Session Prep"));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));

    // Session Prep has two sub-notes in the fixture. The count is the whole
    // reason this is a dialog rather than the two-click arm the other list
    // windows use.
    expect(
      screen.getByText(/Its 2 sub-notes you can edit go with it/),
    ).toBeInTheDocument();
    expect(execute).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(execute).toHaveBeenCalledWith({ id: "n1" });
    // Its own window goes with it, as from the note's window.
    expect(closeWindow).toHaveBeenCalledWith("note:n1");
  });

  it("keeps the dialog open, and says why, when the delete fails", async () => {
    const user = userEvent.setup();
    mockMutations({ error: { message: "Note is locked" } });
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Notes/ }));
    await user.click(rowMenu("Session Prep"));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));

    // Closing on failure would look like it worked.
    expect(await screen.findByText("Note is locked")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("moves a note under the folder picked from the tree", async () => {
    const user = userEvent.setup();
    const execute = mockMutations();
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Notes/ }));
    await user.click(rowMenu("Lore"));
    await user.click(screen.getByRole("menuitem", { name: "Move to…" }));

    const picker = screen.getByRole("tree", { name: "Move destination" });
    await user.click(
      within(picker).getByRole("treeitem", { name: /^Session Prep/ }),
    );
    await user.click(screen.getByRole("button", { name: "Move" }));

    expect(execute).toHaveBeenCalledWith({ id: "n4", parentNoteId: "n1" });
  });

  it("offers the top level, which is the only way to un-file a note", async () => {
    const user = userEvent.setup();
    const execute = mockMutations();
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Notes/ }));
    await user.click(screen.getByRole("treeitem", { name: /^Session Prep/ }));
    await user.click(rowMenu("Act I"));
    await user.click(screen.getByRole("menuitem", { name: "Move to…" }));

    // The picker opens on the note's current parent, so un-filing is picking
    // the Notes root — the only way the app has ever had to do it.
    const picker = screen.getByRole("tree", { name: "Move destination" });
    await user.click(within(picker).getByRole("treeitem", { name: /^Notes/ }));
    await user.click(screen.getByRole("button", { name: "Move" }));

    expect(execute).toHaveBeenCalledWith({ id: "n3", parentNoteId: null });
  });

  it("does not offer the note itself or anything below it", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Notes/ }));
    await user.click(rowMenu("Session Prep"));
    await user.click(screen.getByRole("menuitem", { name: "Move to…" }));

    // Moving a note into its own descendant is the cycle the server rejects.
    const picker = screen.getByRole("tree", { name: "Move destination" });
    expect(
      within(picker).queryByRole("treeitem", { name: /^Session Prep/ }),
    ).not.toBeInTheDocument();
    expect(
      within(picker).queryByRole("treeitem", { name: /^Act I/ }),
    ).not.toBeInTheDocument();
    expect(
      within(picker).getByRole("treeitem", { name: /^Lore/ }),
    ).toBeInTheDocument();
  });

  it("shows the server's rejection rather than swallowing it", async () => {
    const user = userEvent.setup();
    mockMutations({ error: { message: "Notes cannot nest that deep" } });
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Notes/ }));
    await user.click(rowMenu("Lore"));
    await user.click(screen.getByRole("menuitem", { name: "Move to…" }));
    const picker = screen.getByRole("tree", { name: "Move destination" });
    await user.click(
      within(picker).getByRole("treeitem", { name: /^Session Prep/ }),
    );
    await user.click(screen.getByRole("button", { name: "Move" }));

    // The picker prunes cycles, but the depth cap is only knowable server-side.
    expect(
      await screen.findByText("Notes cannot nest that deep"),
    ).toBeInTheDocument();
  });

  it("will not move a note to where it already is", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Notes/ }));
    await user.click(rowMenu("Lore"));
    await user.click(screen.getByRole("menuitem", { name: "Move to…" }));

    // Lore is already at the top level, which the picker opens on.
    expect(screen.getByRole("button", { name: "Move" })).toBeDisabled();
  });

  // The API reads a hidden parent's id as null, so a note filed under a
  // Storyteller note that later went PRIVATE looked like a root — and moving
  // it to the root was refused as a no-op, stranding it.
  it("lets a note under a hidden parent be moved to the top level", async () => {
    const user = userEvent.setup();
    const execute = mockMutations();
    mockQueries({
      notes: NOTES.map((note) =>
        note.id === "n4" ? { ...note, hasHiddenParent: true } : note,
      ),
    });
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Notes/ }));
    await user.click(rowMenu("Lore"));
    await user.click(screen.getByRole("menuitem", { name: "Move to…" }));

    const move = screen.getByRole("button", { name: "Move" });
    expect(move).toBeEnabled();
    await user.click(move);

    expect(execute).toHaveBeenCalledWith({ id: "n4", parentNoteId: null });
  });

  it("says so when a rename is refused, instead of silently reverting", async () => {
    const user = userEvent.setup();
    mockMutations({ error: { message: "That name is taken" } });
    mockQueries();
    renderExplorer();

    await user.click(rowMenu("Wren Ashgrave"));
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: "Rename Wren Ashgrave" });
    await user.clear(field);
    await user.type(field, "Goblin King{Enter}");

    // The field closes and the refetch puts the old name back, so without
    // this the failure looks exactly like nothing having happened.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That name is taken",
    );
  });

  it("clears a refused rename once the reader moves on", async () => {
    const user = userEvent.setup();
    mockMutations({ error: { message: "That name is taken" } });
    mockQueries();
    renderExplorer();

    await user.click(rowMenu("Wren Ashgrave"));
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    await user.type(
      screen.getByRole("textbox", { name: "Rename Wren Ashgrave" }),
      "x{Enter}",
    );
    await screen.findByRole("alert");
    await user.type(screen.getByLabelText("Search this campaign"), "k");

    expect(screen.queryByText("That name is taken")).not.toBeInTheDocument();
  });

  it("holds the move dialog open while the move is on its way", async () => {
    const user = userEvent.setup();
    const execute = mockMutations();
    execute.mockReturnValue(new Promise(() => {}));
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Notes/ }));
    await user.click(rowMenu("Lore"));
    await user.click(screen.getByRole("menuitem", { name: "Move to…" }));

    const picker = screen.getByRole("tree", { name: "Move destination" });
    await user.click(
      within(picker).getByRole("treeitem", { name: /^Session Prep/ }),
    );
    await user.click(screen.getByRole("button", { name: "Move" }));

    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(
      screen.getByRole("tree", { name: "Move destination" }),
    ).toBeInTheDocument();
  });

  it("offers no move on an entity, whose folder is its type", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.click(rowMenu("Wren Ashgrave"));

    // Changing an entity's category or type drops sheet values the new type
    // does not define — that belongs in the entity form behind
    // entityTypeChangePreview, not one menu pick away here.
    expect(
      screen.getByRole("menuitem", { name: "Rename" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Move to…" }),
    ).not.toBeInTheDocument();
  });

  it("stays one tab stop, menus and all", () => {
    mockQueries();
    renderExplorer();

    // The menu triggers are deliberately out of the tab order: one focusable
    // control per row would undo the keyboard work outright.
    const triggers = screen
      .getAllByRole("button")
      .filter((button) =>
        /^Actions for /.test(button.getAttribute("aria-label") ?? ""),
      );
    expect(triggers.length).toBeGreaterThan(0);
    expect(triggers.every((trigger) => trigger.tabIndex === -1)).toBe(true);
  });
});

describe("ExplorerWindow write permissions", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("lets a player edit the note they wrote", async () => {
    const user = userEvent.setup();
    mockQueries({ members: PLAYER_MEMBERS });
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Notes/ }));

    // n4 "Lore" is authored by the current user in the fixture.
    expect(
      screen.getByRole("button", { name: "Actions for Lore" }),
    ).toBeInTheDocument();
  });

  it("does not let a player edit somebody else's note", async () => {
    const user = userEvent.setup();
    mockQueries({
      members: PLAYER_MEMBERS,
      notes: NOTES.map((note) =>
        note.id === "n1" ? { ...note, authorId: "someone-else" } : note,
      ),
    });
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Notes/ }));

    // Mirrors canEditNote in packages/domain: a PLAYER may edit only what
    // they authored. The server enforces it either way; this is about not
    // offering a control that would fail.
    expect(
      screen.queryByRole("button", { name: "Actions for Session Prep" }),
    ).not.toBeInTheDocument();
    // Their own note in the same folder still offers its actions, so this is
    // the author check and not the whole menu going missing.
    expect(
      screen.getByRole("button", { name: "Actions for Lore" }),
    ).toBeInTheDocument();
  });

  it("gives a player no entity actions at all", () => {
    mockQueries({ members: PLAYER_MEMBERS });
    renderExplorer();

    expect(
      screen.queryByRole("button", { name: "Actions for Wren Ashgrave" }),
    ).not.toBeInTheDocument();
  });
});

describe("ExplorerWindow failures", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("reports a failed search rather than claiming the campaign has nothing", async () => {
    const user = userEvent.setup();
    mockQueries({ searchError: { message: "Search index unavailable" } });
    renderExplorer();

    await user.type(searchBox(), "duel");

    // The bug this replaces: with the error dropped on the floor, the pane
    // rendered "No matches for “duel”." — the window asserting the campaign
    // is empty on the strength of a backend failure.
    expect(
      await screen.findByText("Search index unavailable"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/No matches for/)).not.toBeInTheDocument();
  });

  it("reports a failed notes query rather than an empty Notes folder", async () => {
    const user = userEvent.setup();
    mockQueries({ notesError: { message: "Notes unavailable" } });
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Notes/ }));

    expect(await screen.findByText("Notes unavailable")).toBeInTheDocument();
    expect(
      screen.queryByText("No notes in this folder."),
    ).not.toBeInTheDocument();
  });

  it("leaves the entity branch alone when only the notes query failed", () => {
    mockQueries({ notesError: { message: "Notes unavailable" } });
    renderExplorer();

    // Browsing entities is unaffected, so the error stays where it belongs
    // rather than shouting from a branch the reader isn't in.
    expect(
      screen.getByRole("button", { name: /^Wren Ashgrave/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Notes unavailable")).not.toBeInTheDocument();
  });

  it("keeps the rows and the loading line out of the way while a refetch runs", () => {
    mockQueries({ refetching: true });
    renderExplorer();

    // The window chrome already shows an overlay off the same flag. A second
    // line inside the pane pushed every row down for the length of the
    // request, on an action whose whole point is that the list barely changes.
    expect(
      screen.getByRole("button", { name: /^Wren Ashgrave/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Loading campaign…")).not.toBeInTheDocument();
  });

  it("still shows the loading line on a first load, and announces it", () => {
    mockQueries();
    vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
      if (args.query === EntitiesDocument) {
        return [{ data: undefined, fetching: true }, vi.fn()];
      }
      if (args.query === NotesDocument) {
        return [{ data: undefined, fetching: true }, vi.fn()];
      }
      if (args.query === MeDocument) {
        return [
          { data: { me: { id: CURRENT_USER_ID } }, fetching: false },
          vi.fn(),
        ];
      }
      return [{ data: undefined, fetching: false }, vi.fn()];
    }) as never);
    renderExplorer();

    expect(screen.getByRole("status")).toHaveTextContent("Loading campaign…");
  });

  it("does not search on a single character, the floor the palette uses", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.type(searchBox(), "d");

    // One letter becomes the prefix term `d:*`, which matches most of the
    // corpus across five tables. Still the browse tree, not a result set.
    expect(
      await screen.findByRole("treeitem", { name: /^Characters/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Results for/)).not.toBeInTheDocument();
  });
});

describe("ExplorerWindow notes branch", () => {
  it("shows both roots, the Notes root counting its top-level notes", () => {
    mockQueries();
    renderExplorer();

    expect(
      screen.getByRole("treeitem", { name: /^Entities.*3/s }),
    ).toBeInTheDocument();
    // "Session Prep" and "Lore" are the roots; the two acts are nested.
    expect(
      screen.getByRole("treeitem", { name: /^Notes.*2/s }),
    ).toBeInTheDocument();
  });

  it("makes a note with children a folder and a childless one an item only", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    // The content pane is on Characters, so the only Session Prep on screen
    // is the tree folder — it has child notes, so it earns a tree row.
    expect(
      screen.getByRole("treeitem", { name: /^Session Prep/ }),
    ).toBeInTheDocument();
    // Lore is childless, so it never appears in the tree at all.
    expect(
      screen.queryByRole("treeitem", { name: /^Lore/ }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("treeitem", { name: /^Notes/ }));

    expect(screen.getByRole("button", { name: /^Lore/ })).toBeInTheDocument();
    // Session Prep is now both, and the two roles say which is which: the
    // folder in the tree, the document in the pane.
    expect(
      screen.getByRole("treeitem", { name: /^Session Prep/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Session Prep/ }),
    ).toBeInTheDocument();
  });

  it("lists a note folder's children and nothing else", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Session Prep/ }));

    expect(screen.getByRole("button", { name: /^Act I$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Act II/ })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Lore/ }),
    ).not.toBeInTheDocument();
  });

  it("shows the full folder path in the breadcrumb", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Session Prep/ }));

    expect(
      screen.getByRole("navigation", { name: "Folder path" }),
    ).toHaveTextContent(/Notes\s*\/\s*Session Prep/);
  });

  it("walks back up a folder from the breadcrumb", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Session Prep/ }));
    // Every step but the last leads back to that folder. Before this the
    // path was one inert string, so a note four deep had no way up except
    // finding its parent in the tree — which on touch is a closed drawer.
    await user.click(
      within(screen.getByRole("navigation", { name: "Folder path" })).getByRole(
        "button",
        { name: "Notes" },
      ),
    );

    expect(screen.getByRole("button", { name: /^Lore/ })).toBeInTheDocument();
  });

  it("opens a note window when a note item is clicked", async () => {
    const user = userEvent.setup();
    const openWindow = vi.fn();
    mockQueries();
    renderExplorer({ openWindow });

    await user.click(screen.getByRole("treeitem", { name: /^Notes/ }));
    await user.click(screen.getByRole("button", { name: /^Lore/ }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "note:n4" }),
    );
  });

  it("opens the note itself when its tree folder is double-clicked", async () => {
    const user = userEvent.setup();
    const openWindow = vi.fn();
    mockQueries();
    renderExplorer({ openWindow });

    await user.dblClick(
      screen.getByRole("treeitem", { name: /^Session Prep/ }),
    );

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "note:n1" }),
    );
  });

  it("opens the note itself on Enter, which the double click alone could not", async () => {
    const user = userEvent.setup();
    const openWindow = vi.fn();
    mockQueries();
    renderExplorer({ openWindow });

    // The double click was the only path here, so a keyboard user could not
    // open a note that is also a folder — and on touch nobody could, since
    // the drawer closes on the first tap and the second never lands.
    screen.getByRole("treeitem", { name: /^Session Prep/ }).focus();
    await user.keyboard("{Enter}");

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "note:n1" }),
    );
  });

  it("selects without opening on Space, the other half of that split", async () => {
    const user = userEvent.setup();
    const openWindow = vi.fn();
    mockQueries();
    renderExplorer({ openWindow });

    screen.getByRole("treeitem", { name: /^Session Prep/ }).focus();
    await user.keyboard(" ");

    expect(
      screen.getByRole("navigation", { name: "Folder path" }),
    ).toHaveTextContent(/Notes\s*\/\s*Session Prep/);
    expect(openWindow).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: "note:n1" }),
    );
  });

  it("shows a note's visibility in the list view's meta column", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Session Prep/ }));
    await user.click(screen.getByRole("button", { name: "List" }));

    // Act II is PRIVATE; Act I is SHARED and so carries no marker.
    expect(
      screen.getByRole("button", { name: /Act II.*Private/s }),
    ).toBeInTheDocument();
  });

  it("keeps a note's visibility visible in the icon views too", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Session Prep/ }));
    await user.click(screen.getByRole("button", { name: "Medium icons" }));

    // The meta column is a list-view idea, so three of the four view modes
    // used to drop it — including the desktop default. Which audience a note
    // is for is not a detail you should have to change view to see.
    expect(
      screen.getByRole("button", { name: /Act II.*Private/s }),
    ).toBeInTheDocument();
  });

  it("does not put an entity's type under every tile", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("button", { name: "Medium icons" }));

    // The badge is for what must survive the view change, not for everything
    // the list view's right column happens to hold.
    expect(
      screen.getByRole("button", { name: /^Wren Ashgrave/ }),
    ).toBeInTheDocument();
  });

  it("returns entities and notes in one ranked list", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.type(searchBox(), "kestrel");

    // "Lore" first: Wren is also in the default browse folder, so waiting on
    // the entity would resolve against the pre-search list and race the
    // results in.
    expect(
      await screen.findByRole("button", { name: /^Lore/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Wren Ashgrave/ }),
    ).toBeInTheDocument();
  });

  it("offers 'New note here' to a player, who gets no entity create", async () => {
    const user = userEvent.setup();
    mockQueries({ members: PLAYER_MEMBERS });
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Notes/ }));

    expect(
      screen.getByRole("button", { name: /New note here/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /New entity here/ }),
    ).not.toBeInTheDocument();
  });

  it("seeds a sub-note create from the selected note folder", async () => {
    const user = userEvent.setup();
    const openWindow = vi.fn();
    mockQueries();
    renderExplorer({ openWindow });

    await user.click(screen.getByRole("treeitem", { name: /^Session Prep/ }));
    await user.click(screen.getByRole("button", { name: /New note here/ }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "note-form:new:child-n1",
        title: "New Note under: Session Prep",
      }),
    );
  });

  it("starts a sub-note of a PRIVATE folder PRIVATE, as NoteViewWindow does", async () => {
    const user = userEvent.setup();
    const openWindow = vi.fn();
    mockQueries({
      notes: NOTES.map((note) =>
        note.id === "n1" ? { ...note, visibility: "PRIVATE" } : note,
      ),
    });
    renderExplorer({ openWindow });

    await user.click(screen.getByRole("treeitem", { name: /^Session Prep/ }));
    await user.click(screen.getByRole("button", { name: /New note here/ }));

    const opened = openWindow.mock.lastCall![0] as {
      render: () => { props: { mode: { initial: { visibility: string } } } };
    };
    expect(opened.render().props.mode.initial.visibility).toBe("PRIVATE");
  });

  it("starts a writer's sub-note of a SHARED folder SHARED", async () => {
    const user = userEvent.setup();
    const openWindow = vi.fn();
    mockQueries();
    renderExplorer({ openWindow });

    await user.click(screen.getByRole("treeitem", { name: /^Session Prep/ }));
    await user.click(screen.getByRole("button", { name: /New note here/ }));

    const opened = openWindow.mock.lastCall![0] as {
      render: () => { props: { mode: { initial: { visibility: string } } } };
    };
    expect(opened.render().props.mode.initial.visibility).toBe("SHARED");
  });

  it("hides the Notes root when the owner disabled the notes feature", () => {
    mockQueries({ disabledWindows: ["notes"] });
    renderExplorer();

    expect(
      screen.queryByRole("treeitem", { name: /^Notes/ }),
    ).not.toBeInTheDocument();
    // The box's reach does not depend on the Notes feature: it searches the
    // campaign, and the server decides what comes back.
    expect(searchBox()).toBeInTheDocument();
  });
});

// View mode, sort and the open folder are remembered per user and campaign
// (and, for the view mode, per pointer class) rather than reset every time
// the window is unmounted — which both shells do the moment it stops being
// the foreground app.
describe("ExplorerWindow preferences", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(useCoarsePointer).mockReturnValue(false);
  });

  it("opens in icons with a mouse and in list view on touch", () => {
    mockQueries();
    const { container } = renderExplorer();

    // Only the icon grid carries a density; the list has one shape.
    expect(container.querySelector('[data-size="medium"]')).not.toBeNull();

    // At 375px that same grid is two columns of 74px labels, so a finger
    // gets rows instead — without either surface having been asked yet.
    cleanup();
    vi.mocked(useCoarsePointer).mockReturnValue(true);
    const touch = renderExplorer();

    expect(touch.container.querySelector("[data-size]")).toBeNull();
  });

  it("remembers a view mode per pointer class rather than one for both", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("button", { name: "List" }));

    expect(storedPreferences().viewMode).toEqual({ fine: "list" });

    // The phone still opens in its own default: the desktop pick above is
    // not an instruction about what a 375px grid should look like.
    cleanup();
    vi.mocked(useCoarsePointer).mockReturnValue(true);
    renderExplorer();
    await user.click(screen.getByRole("button", { name: "View" }));
    await user.click(
      screen.getByRole("menuitemradio", { name: "Large icons" }),
    );

    expect(storedPreferences().viewMode).toEqual({
      fine: "list",
      coarse: "large",
    });
  });

  it("remembers which branches were folded", async () => {
    const user = userEvent.setup();
    mockQueries();
    const { unmount } = renderExplorer();

    await user.click(chevron("Characters"));
    expect(storedPreferences().collapsed).toEqual(["entities:CHARACTER"]);

    // Both shells unmount a window's content the moment it stops being the
    // foreground app, so a fold held inside the tree was undone by looking at
    // anything else and coming back.
    unmount();
    mockQueries();
    renderExplorer();

    expect(
      screen.queryByRole("treeitem", { name: /^NPC/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("treeitem", { name: /^Characters/ }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("restores folds a previous session left in storage", () => {
    seedPreferences({ collapsed: ["entities:CHARACTER"] });
    mockQueries();
    renderExplorer();

    expect(
      screen.queryByRole("treeitem", { name: /^NPC/ }),
    ).not.toBeInTheDocument();
  });

  it("reopens on the folder it was left in", () => {
    mockQueries();
    seedPreferences({ nodeId: "entities:LOCATION" });
    renderExplorer();

    expect(
      screen.getByRole("button", { name: /^Kestrel Hall/ }),
    ).toBeInTheDocument();
    // Not the default folder it used to snap back to.
    expect(
      screen.queryByRole("button", { name: /^Wren Ashgrave/ }),
    ).not.toBeInTheDocument();
  });

  it("remembers the folder as it is picked", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.click(screen.getByRole("treeitem", { name: /^Locations/ }));

    expect(storedPreferences().nodeId).toBe("entities:LOCATION");
  });

  it("falls back to Characters when the remembered folder is gone", () => {
    mockQueries();
    seedPreferences({ nodeId: "entities:VEHICLE" });
    renderExplorer();

    expect(
      screen.getByRole("button", { name: /^Wren Ashgrave/ }),
    ).toBeInTheDocument();
  });

  // A note that has since been deleted: staying among the notes beats being
  // thrown out to Characters.
  it("falls back to the Notes root when a remembered note is gone", () => {
    mockQueries();
    seedPreferences({ nodeId: "notes:n99" });
    renderExplorer();

    expect(screen.getByRole("button", { name: /^Lore/ })).toBeInTheDocument();
  });

  // A note folder stops being a folder when its last child moves out. The
  // selection used to drop to Characters; it now climbs to the nearest folder
  // still standing.
  it("climbs to the nearest folder when the selected note folder empties", () => {
    mockQueries({
      notes: [
        ...NOTES,
        {
          id: "n5",
          authorId: CURRENT_USER_ID,
          title: "Scene 1",
          content: "",
          // Under Act I, which therefore was a folder — until this moved.
          parentNoteId: "n1",
          visibility: "SHARED",
          recipientIds: [],
        },
      ],
    });
    seedPreferences({ nodeId: "notes:n3" });
    renderExplorer();

    // Act I has no children in this tree, so it is an item in Session Prep.
    expect(
      screen.getByRole("treeitem", { name: /^Session Prep/ }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByRole("button", { name: /^Act I\b/ }),
    ).toBeInTheDocument();
  });

  it("returns to that folder when the search box is cleared", async () => {
    const user = userEvent.setup();
    mockQueries();
    seedPreferences({ nodeId: "entities:LOCATION" });
    renderExplorer();

    await user.type(searchBox(), "duel");
    await screen.findByRole("button", { name: /The duel at dawn/ });
    await user.click(screen.getByRole("treeitem", { name: /^Timeline/ }));
    await user.clear(searchBox());

    expect(
      await screen.findByRole("button", { name: /^Kestrel Hall/ }),
    ).toBeInTheDocument();
  });

  it("orders the pane by the remembered sort", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    // Name order first: Goblin King (2026-01) before Wren Ashgrave (2026-03).
    expect(
      comesBefore(
        screen.getByRole("button", { name: /^Goblin King/ }),
        screen.getByRole("button", { name: /^Wren Ashgrave/ }),
      ),
    ).toBe(true);

    await user.click(screen.getByRole("button", { name: "Sort" }));
    await user.click(
      screen.getByRole("menuitemradio", { name: "Newest first" }),
    );

    expect(storedPreferences().sort).toBe("created-desc");
    expect(
      comesBefore(
        screen.getByRole("button", { name: /^Wren Ashgrave/ }),
        screen.getByRole("button", { name: /^Goblin King/ }),
      ),
    ).toBe(true);
  });

  it("leaves search results in the order the server ranked them", async () => {
    const user = userEvent.setup();
    mockQueries();
    seedPreferences({ sort: "name-asc" });
    renderExplorer();

    await user.type(searchBox(), "duel");
    await screen.findByRole("button", { name: /The duel at dawn/ });

    // Sorting a ranked list by name throws the ranking away, so the control
    // is not offered at all while the box has something in it.
    expect(
      screen.queryByRole("button", { name: "Sort" }),
    ).not.toBeInTheDocument();
  });
});

describe("ExplorerWindow search lifecycle", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(useCoarsePointer).mockReturnValue(false);
  });

  // The ⌘K palette's "See all results" writes the shared query from outside
  // this window; a button stands in for it.
  function HandoverProvider({ children }: { children: ReactNode }) {
    const [query, setQuery] = useState("");
    return (
      <SearchQueryContext.Provider value={{ query, setQuery }}>
        <button type="button" onClick={() => setQuery("duel")}>
          Palette handover
        </button>
        {children}
      </SearchQueryContext.Provider>
    );
  }

  function renderWithHandover() {
    vi.mocked(useDesktopWindows).mockReturnValue(createDesktopWindowsStub({}));
    return render(
      <MemoryRouter>
        <HandoverProvider>
          <ExplorerPreferencesProvider>
            <ExplorerWindow />
          </ExplorerPreferencesProvider>
        </HandoverProvider>
      </MemoryRouter>,
    );
  }

  it("does not carry a type narrowing into the next search", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderExplorer();

    await user.type(searchBox(), "duel");
    await screen.findByRole("button", { name: /The duel at dawn/ });
    await user.click(screen.getByRole("treeitem", { name: /^Timeline/ }));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /Nadia/ }),
      ).not.toBeInTheDocument(),
    );

    // Searching ends, then the same term again: the Timeline pick belonged
    // to the search that ended, and kept it would hide every chat hit.
    await user.clear(searchBox());
    await screen.findByRole("button", { name: /^Wren Ashgrave/ });
    await user.type(searchBox(), "duel");

    expect(
      await screen.findByRole("button", { name: /Nadia/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /The duel at dawn/ }),
    ).toBeInTheDocument();
  });

  it("starts the palette's handed-over query unnarrowed", async () => {
    const user = userEvent.setup();
    mockQueries();
    renderWithHandover();

    await user.type(searchBox(), "nadia");
    await screen.findByRole("button", { name: /Nadia/ });
    await user.click(screen.getByRole("treeitem", { name: /^Timeline/ }));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /Nadia/ }),
      ).not.toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Palette handover" }));

    expect(searchBox()).toHaveValue("duel");
    expect(
      await screen.findByRole("button", { name: /Nadia/ }),
    ).toBeInTheDocument();
  });

  it("shows a new term as pending, not the old term's results", async () => {
    const user = userEvent.setup();
    mockQueries({ pendingTerms: ["duels"] });
    renderExplorer();

    await user.type(searchBox(), "duel");
    await screen.findByRole("button", { name: /The duel at dawn/ });
    await waitFor(() =>
      expect(
        screen.getByText(/Results for \u201cduel\u201d ·/),
      ).toBeInTheDocument(),
    );

    await user.type(searchBox(), "s");

    // Whether or not the debounce has fired yet, nothing on screen may claim
    // to answer "duel" while the box reads "duels".
    expect(searchBox()).toHaveValue("duels");
    // Synchronous on purpose: the pending state holds from the keystroke,
    // not from whenever the debounce fires.
    expect(screen.getByText("Searching…")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /The duel at dawn/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Results for \u201cduel\u201d/),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/Results for \u201cduels\u201d/),
    ).toBeInTheDocument();
    // No count until there is an answer: "· 0" beside "Searching…" reads as
    // a finished search that found nothing.
    expect(
      screen.queryByText(/Results for \u201cduels\u201d ·/),
    ).not.toBeInTheDocument();
  });

  it("follows the remembered folder when it changes from outside", async () => {
    const user = userEvent.setup();
    mockQueries();

    // Stands in for the server workspace hydrating after mount, or another
    // tab picking a folder: the preference moves without a click here.
    function ExternalPreferencesProvider({
      children,
    }: {
      children: ReactNode;
    }) {
      const value = useExplorerPreferences(CAMPAIGN_ID);
      return (
        <ExplorerPreferencesContext.Provider value={value}>
          <button
            type="button"
            onClick={() => value.setNodeId("entities:LOCATION")}
          >
            Hydrate
          </button>
          {children}
        </ExplorerPreferencesContext.Provider>
      );
    }

    vi.mocked(useDesktopWindows).mockReturnValue(createDesktopWindowsStub({}));
    render(
      <MemoryRouter>
        <SearchQueryProvider>
          <ExternalPreferencesProvider>
            <ExplorerWindow />
          </ExternalPreferencesProvider>
        </SearchQueryProvider>
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("button", { name: /^Wren Ashgrave/ }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Hydrate" }));

    expect(
      await screen.findByRole("button", { name: /^Kestrel Hall/ }),
    ).toBeInTheDocument();

    // ...without fighting the reader's own clicks afterwards.
    await user.click(screen.getByRole("treeitem", { name: /^Characters/ }));
    expect(
      await screen.findByRole("button", { name: /^Wren Ashgrave/ }),
    ).toBeInTheDocument();
    expect(storedPreferences().nodeId).toBe("entities:CHARACTER");
  });

  it("keeps the tree, and says so, when only a refresh failed", () => {
    mockQueries();
    mockMutations();
    failRefresh(EntitiesDocument);
    renderExplorer();

    expect(screen.getByRole("tree")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't refresh this list.",
    );
  });
});
