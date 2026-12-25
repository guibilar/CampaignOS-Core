import { failQuery } from "../lib/failQueryStub";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useClient, useMutation, useQuery, useSubscription } from "urql";

import { BACK_GUARD_KEY } from "../lib/mobileBackGuard";
import { CampaignDesktopPage } from "./CampaignDesktopPage";
import {
  CampaignDiceRollsDocument,
  CampaignSoundscapeDocument,
  CampaignTimersDocument,
  CampaignDocument,
  CharacterOptionsDocument,
  CampaignInvitesDocument,
  CampaignThemeDocument,
  EntitiesDocument,
  MeDocument,
  MyWorkspaceStateDocument,
  PluginStateDocument,
  NotesDocument,
  SearchCampaignDocument,
  SessionsDocument,
  CampaignChatMessagesDocument,
  UnreadChatCountDocument,
  UserByCampaignOsNumberDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return {
    ...actual,
    useClient: vi.fn(),
    useQuery: vi.fn(),
    useMutation: vi.fn(),
    useSubscription: vi.fn(),
  };
});

// The chat feed (owned by this page since the subscription was hoisted out of
// ChatWindow) reaches for the client directly to run its reconnect catch-up.
// No test here drives a reconnect, so the query never resolves anything.
vi.mocked(useClient).mockReturnValue({
  query: vi.fn().mockReturnValue({
    toPromise: vi.fn().mockResolvedValue({ data: undefined }),
  }),
} as never);

// Real urql mutate functions always return a Promise<OperationResult> —
// useWorkspaceStateSync chains .then() off it (KAN-183), so the mock needs
// to honor that shape even though this file doesn't assert on any
// particular mutation's result.
vi.mocked(useMutation).mockImplementation((() => [
  { fetching: false, stale: false },
  vi.fn().mockResolvedValue({ data: {} }),
]) as never);

// ForceOpenEntityListener (KAN-133 side A) and its timeline twin
// ForceOpenEventListener are both mounted here unconditionally (mobile and
// desktop alike) — no test in this file exercises a delivered payload, so
// every subscription always resolves with no data.
vi.mocked(useSubscription).mockImplementation((() => [
  { data: undefined, fetching: false, stale: false },
  vi.fn(),
]) as never);

// Spied rather than replaced: the page's live-refresh wiring is asserted on
// directly, since no test here delivers a real campaignDataChanged payload.
vi.mock("../lib/LiveUpdatesContext", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/LiveUpdatesContext")>();
  return { ...actual, useLiveRefresh: vi.fn(actual.useLiveRefresh) };
});

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useParams: () => ({ id: "camp-1" }) };
});

const CURRENT_USER_ID = "user-1";

function mockMatchMedia(matches: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

function setupMocks({
  fetching = false,
  // No result yet at all — the first load, as opposed to a refetch that
  // still holds the previous one.
  pending = false,
  campaign = {
    id: "camp-1",
    name: "The Ash Company War",
    members: [
      {
        userId: CURRENT_USER_ID,
        role: "OWNER",
        user: { id: CURRENT_USER_ID, displayName: "me" },
      },
    ],
  } as {
    id: string;
    name: string;
    archivedAt?: string | null;
    members: {
      userId: string;
      role: string;
      user: { id: string; displayName: string };
    }[];
  } | null,
}: {
  fetching?: boolean;
  pending?: boolean;
  campaign?: {
    id: string;
    name: string;
    archivedAt?: string | null;
    members: {
      userId: string;
      role: string;
      user: { id: string; displayName: string };
    }[];
  } | null;
} = {}) {
  // Built once per setupMocks() call, not inline per branch below —
  // MobileDiceDrawer (mounted, even closed, on the mobile branch) compares
  // this object's identity across renders, so a fresh object on every
  // invocation reads as "new page" every render and loops forever (same
  // pitfall MobileDiceDrawer.test.tsx documents).
  const diceRollsResult = {
    data: { campaignDiceRolls: { rolls: [], hasMore: false } },
    fetching: false,
    stale: false,
  };

  // Built once, not inside the closure below: the chat feed folds each new
  // page into its accumulated list by comparing `data` identity, so a fresh
  // object per render is seen as a fresh page forever and loops (the pitfall
  // MobileDiceDrawer.test.tsx documents, one component further along).
  const chatResult = {
    data: { campaignChatMessages: { messages: [], hasMore: false } },
    fetching: false,
    stale: false,
  };
  const unreadResult = {
    data: { unreadChatCount: { count: 0, capped: false } },
    fetching: false,
    stale: false,
  };
  // The clock re-anchors on every new `serverNow`, so one minted per render
  // loops whenever a render takes longer than the clock's millisecond.
  const soundscapeResult = {
    data: {
      campaignSoundscape: {
        campaignId: "campaign-1",
        serverNow: new Date().toISOString(),
        maxChannels: 8,
        channels: [],
      },
    },
    fetching: false,
    stale: false,
  };
  const userLookupResult = {
    data: { userByCampaignOsNumber: null },
    fetching: false,
    stale: false,
  };

  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MeDocument) {
      return [
        {
          data: { me: { id: CURRENT_USER_ID, email: "me@example.com" } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }

    if (args.query === CampaignDocument) {
      return [
        { data: pending ? undefined : { campaign }, fetching, stale: false },
        vi.fn(),
      ];
    }

    // Paused inside InviteMemberDialog until a full number is typed, but this
    // mock is asked about every query the tree declares, paused or not.
    if (args.query === UserByCampaignOsNumberDocument) {
      return [userLookupResult, vi.fn()];
    }

    if (args.query === CampaignChatMessagesDocument) {
      return [chatResult, vi.fn()];
    }

    if (args.query === UnreadChatCountDocument) {
      return [unreadResult, vi.fn()];
    }

    if (args.query === EntitiesDocument) {
      return [
        { data: { entities: [] }, fetching: false, stale: false },
        vi.fn(),
      ];
    }

    if (args.query === CharacterOptionsDocument) {
      return [
        { data: { entities: [] }, fetching: false, stale: false },
        vi.fn(),
      ];
    }

    if (args.query === SessionsDocument) {
      return [
        { data: { sessions: [] }, fetching: false, stale: false },
        vi.fn(),
      ];
    }

    if (args.query === NotesDocument) {
      return [{ data: { notes: [] }, fetching: false, stale: false }, vi.fn()];
    }

    if (args.query === MyWorkspaceStateDocument) {
      return [
        { data: { myWorkspaceState: null }, fetching: false, stale: false },
        vi.fn(),
      ];
    }

    if (args.query === CampaignThemeDocument) {
      return [
        { data: { campaignTheme: null }, fetching: false, stale: false },
        vi.fn(),
      ];
    }

    if (args.query === CampaignInvitesDocument) {
      return [
        { data: { campaignInvites: [] }, fetching: false, stale: false },
        vi.fn(),
      ];
    }

    if (args.query === CampaignDiceRollsDocument) {
      return [diceRollsResult, vi.fn()];
    }

    // TimerTrayWidget is mounted unconditionally here (like SoundboardWidget),
    // so this query runs on every render of the page.
    if (args.query === CampaignTimersDocument) {
      return [
        { data: { campaignTimers: [] }, fetching: false, stale: false },
        vi.fn(),
      ];
    }

    // SoundboardWidget is mounted unconditionally too, for the same reason.
    if (args.query === CampaignSoundscapeDocument) {
      return [soundscapeResult, vi.fn()];
    }

    // The ⌘K palette is mounted unconditionally and asks searchCampaign as
    // soon as anything is typed. Nothing here types, so it stays paused —
    // but urql's hook still runs, and still needs an answer.
    if (args.query === SearchCampaignDocument) {
      return [{ data: undefined, fetching: false, stale: false }, vi.fn()];
    }

    // RoundClockAutoAdvance is mounted unconditionally too — a shot clock has
    // to keep working with the Combat window minimized — so it reads the
    // campaign's combat state on every render of the page.
    if (args.query === PluginStateDocument) {
      return [
        { data: { pluginState: null }, fetching: false, stale: false },
        vi.fn(),
      ];
    }

    throw new Error("Unexpected query in test");
  }) as never);
}

function renderPage() {
  render(
    <MemoryRouter>
      <CampaignDesktopPage />
    </MemoryRouter>,
  );
}

// createDefaultLayout() scales window geometry to the actual viewport;
// pinning it to the reference size its numbers were tuned against keeps the
// seeded-layout fixtures below exact and predictable.
const REFERENCE_LAYOUT = {
  members: { x: 356, y: 24, width: 380, height: 320, hidden: false, z: 3 },
  sessions: { x: 754, y: 24, width: 398, height: 340, hidden: false, z: 2 },
};

function seedOpenLayout(entries: Partial<typeof REFERENCE_LAYOUT>) {
  localStorage.setItem("campaignos:desktop:camp-1", JSON.stringify(entries));
}

describe("CampaignDesktopPage", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("innerWidth", 1280);
    vi.stubGlobal("innerHeight", 800);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a loading state while the campaign query is in flight", () => {
    mockMatchMedia(false);
    setupMocks({ fetching: true, pending: true });
    renderPage();

    expect(screen.getByText("Loading campaign…")).toBeInTheDocument();
  });

  it("keeps the desktop up while the campaign is refetched", () => {
    mockMatchMedia(false);
    // A live CAMPAIGN ping re-runs the query network-only; urql may report
    // fetching while still holding the previous result. Tearing the desktop
    // down for it unmounted every window, drafts included.
    setupMocks({ fetching: true });
    renderPage();

    expect(screen.queryByText("Loading campaign…")).not.toBeInTheDocument();
    expect(screen.getByTestId("desktop-board")).toBeInTheDocument();
  });

  it("re-reads the campaign when the viewer's own membership changes", async () => {
    // The role lives on the campaign's member list: a demoted Storyteller kept
    // the writer desktop, and a promoted Player never got the Storyteller
    // windows, until a reload.
    mockMatchMedia(false);
    setupMocks();
    renderPage();

    const { useLiveRefresh } = await import("../lib/LiveUpdatesContext");
    const memberCall = vi
      .mocked(useLiveRefresh)
      .mock.calls.find(
        ([resources, , options]) =>
          resources.includes("MEMBER") && options?.id === CURRENT_USER_ID,
      );

    expect(memberCall).toBeDefined();
  });

  it("sends the reader home with a notice when the campaign is archived", async () => {
    mockMatchMedia(false);
    setupMocks({
      campaign: {
        id: "camp-1",
        name: "The Ash Company War",
        archivedAt: "2026-11-01T00:00:00.000Z",
        members: [
          {
            userId: CURRENT_USER_ID,
            role: "OWNER",
            user: { id: CURRENT_USER_ID, displayName: "me" },
          },
        ],
      },
    });
    function Dashboard() {
      const location = useLocation();
      return (
        <p>
          dashboard:{" "}
          {(location.state as { notice?: string } | null)?.notice ?? ""}
        </p>
      );
    }
    render(
      <MemoryRouter initialEntries={["/campaigns/camp-1"]}>
        <Routes>
          <Route path="/campaigns/:id" element={<CampaignDesktopPage />} />
          <Route path="/dashboard" element={<Dashboard />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      await screen.findByText("dashboard: This campaign was archived."),
    ).toBeInTheDocument();
  });

  // The mobile shell pushes a history guard while an app is in front. An
  // archived campaign used to mount that shell first and then replace the
  // guard with /dashboard, leaving the campaign entry under the dashboard:
  // every Back re-entered the campaign, re-pushed the guard and redirected
  // again, so the reader could never Back out.
  it("never mounts the mobile shell (or its Back guard) for an archived campaign", async () => {
    mockMatchMedia(true);
    seedOpenLayout({ members: REFERENCE_LAYOUT.members });
    setupMocks({
      campaign: {
        id: "camp-1",
        name: "The Ash Company War",
        archivedAt: "2026-11-01T00:00:00.000Z",
        members: [
          {
            userId: CURRENT_USER_ID,
            role: "OWNER",
            user: { id: CURRENT_USER_ID, displayName: "me" },
          },
        ],
      },
    });
    const pushState = vi.spyOn(window.history, "pushState");
    function Dashboard() {
      return <p>dashboard</p>;
    }
    render(
      <MemoryRouter initialEntries={["/campaigns/camp-1"]}>
        <Routes>
          <Route path="/campaigns/:id" element={<CampaignDesktopPage />} />
          <Route path="/dashboard" element={<Dashboard />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("dashboard")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Navigation" })).toBeNull();
    const guardPushes = pushState.mock.calls.filter(
      ([state]) =>
        typeof state === "object" &&
        state !== null &&
        (state as Record<string, unknown>)[BACK_GUARD_KEY] === true,
    );
    expect(guardPushes).toHaveLength(0);
    pushState.mockRestore();
  });

  it("steps off a guard left by an earlier visit before redirecting an archived campaign", async () => {
    mockMatchMedia(true);
    window.history.replaceState({ [BACK_GUARD_KEY]: true }, "");
    const order: string[] = [];
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {
      order.push("back");
      window.history.replaceState({}, "");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    setupMocks({
      campaign: {
        id: "camp-1",
        name: "The Ash Company War",
        archivedAt: "2026-11-01T00:00:00.000Z",
        members: [
          {
            userId: CURRENT_USER_ID,
            role: "OWNER",
            user: { id: CURRENT_USER_ID, displayName: "me" },
          },
        ],
      },
    });
    function Dashboard() {
      order.push("dashboard");
      return <p>dashboard</p>;
    }
    render(
      <MemoryRouter initialEntries={["/campaigns/camp-1"]}>
        <Routes>
          <Route path="/campaigns/:id" element={<CampaignDesktopPage />} />
          <Route path="/dashboard" element={<Dashboard />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("dashboard")).toBeInTheDocument();
    expect(order[0]).toBe("back");
    back.mockRestore();
    window.history.replaceState({}, "");
  });

  it("shows a not-found message when the campaign is null", () => {
    mockMatchMedia(false);
    setupMocks({ campaign: null });
    renderPage();

    expect(screen.getByText("Campaign not found.")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to dashboard" }),
    ).toBeInTheDocument();
  });

  it("offers a retry, not a not-found, when the campaign fails to load", async () => {
    mockMatchMedia(false);
    setupMocks({ campaign: null });
    const reexecute = failQuery(CampaignDocument);
    renderPage();

    expect(screen.queryByText("Campaign not found.")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reexecute).toHaveBeenCalled();
  });

  it("renders the desktop board and taskbar above the breakpoint", () => {
    mockMatchMedia(false);
    setupMocks();
    renderPage();

    expect(screen.getByTestId("desktop-board")).toBeInTheDocument();
    expect(
      screen.getByRole("toolbar", { name: "Open windows" }),
    ).toBeInTheDocument();
    // Role moved from the old page header to the taskbar tray. Queried by
    // title, since MembersWindow's role picker also has an "Owner" option.
    expect(screen.getByTitle("Your role in this campaign")).toHaveTextContent(
      "Owner",
    );
  });

  it("shows an empty taskbar when nothing has been opened yet", () => {
    mockMatchMedia(false);
    setupMocks();
    renderPage();

    // KAN-269: no catalog window opens itself on a fresh desktop.
    const tasks = screen.getByRole("toolbar", { name: "Open windows" });
    expect(within(tasks).queryAllByRole("button")).toHaveLength(0);
  });

  it("puts every open window on the taskbar", () => {
    mockMatchMedia(false);
    seedOpenLayout({
      members: REFERENCE_LAYOUT.members,
      sessions: REFERENCE_LAYOUT.sessions,
    });
    setupMocks();
    renderPage();

    const tasks = screen.getByRole("toolbar", { name: "Open windows" });
    expect(
      within(tasks).getByRole("button", { name: /Members/ }),
    ).toBeInTheDocument();
    expect(
      within(tasks).getByRole("button", { name: /Sessions/ }),
    ).toBeInTheDocument();
    expect(
      within(tasks).queryByRole("button", { name: /Timeline/ }),
    ).not.toBeInTheDocument();
  });

  it("opens the start menu from the taskbar, with the campaign name in it", async () => {
    const user = userEvent.setup();
    mockMatchMedia(false);
    setupMocks();
    renderPage();

    await user.click(screen.getByRole("button", { name: /CampaignOS/ }));

    const menu = screen.getByRole("dialog", { name: "Start menu" });
    expect(
      within(menu).getByRole("heading", { name: "The Ash Company War" }),
    ).toBeInTheDocument();
  });

  it("minimizes the focused window from its taskbar button and restores it", async () => {
    const user = userEvent.setup();
    mockMatchMedia(false);
    seedOpenLayout({
      members: REFERENCE_LAYOUT.members,
      sessions: REFERENCE_LAYOUT.sessions,
    });
    setupMocks();
    renderPage();

    const tasks = screen.getByRole("toolbar", { name: "Open windows" });
    // Members ships on top of Sessions in this seeded layout, so it is the
    // focused window and its button rolls it down rather than raising it.
    const membersTask = within(tasks).getByRole("button", { name: /Members/ });
    expect(membersTask).toHaveAttribute("aria-pressed", "true");

    await user.click(membersTask);
    expect(
      screen.queryByRole("button", { name: "Close Members" }),
    ).not.toBeInTheDocument();
    expect(membersTask).toHaveAttribute("aria-pressed", "false");

    await user.click(membersTask);
    expect(
      screen.getByRole("button", { name: "Close Members" }),
    ).toBeInTheDocument();
  });

  it("renders the Android-style mobile shell below the breakpoint", () => {
    mockMatchMedia(true);
    setupMocks();
    renderPage();

    expect(screen.queryByTestId("desktop-board")).not.toBeInTheDocument();
    // No PC taskbar/start menu on a phone — the Back/Home/Recents nav bar
    // replaces them.
    expect(
      screen.queryByRole("toolbar", { name: "Open windows" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Navigation" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Home" })).toBeInTheDocument();
  });

  it("shows the mobile home screen when nothing has been opened yet", () => {
    mockMatchMedia(true);
    setupMocks();
    renderPage();

    // KAN-269: no catalog window opens itself, so the launcher's home
    // screen — not any particular window — is what a phone shows first.
    expect(
      screen.queryByRole("heading", { name: "Members" }),
    ).not.toBeInTheDocument();
  });

  it("shows the top window as the single mobile panel", () => {
    mockMatchMedia(true);
    seedOpenLayout({
      members: REFERENCE_LAYOUT.members,
      sessions: REFERENCE_LAYOUT.sessions,
    });
    setupMocks();
    renderPage();

    // Members ships on top of Sessions in this seeded layout, so that is the
    // panel a phone shows; the taskbar switches to the others.
    expect(
      screen.getByRole("heading", { name: "Members" }),
    ).toBeInTheDocument();
  });
});
