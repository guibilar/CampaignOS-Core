import { failQuery } from "../lib/failQueryStub";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery, useSubscription } from "urql";

import { DiceRollsWindow } from "./DiceRollsWindow";
import type { DiceRollRow } from "./DiceRollsWindow";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import { LiveUpdatesContext } from "../lib/LiveUpdatesContext";
import type { LiveUpdatesValue } from "../lib/LiveUpdatesContext";
import {
  CampaignDiceRollsDocument,
  CampaignDocument,
  CharacterOptionsDocument,
  MeDocument,
  OnCampaignDiceRolledDocument,
  RollDiceDocument,
  SessionsDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return {
    ...actual,
    useMutation: vi.fn(),
    useQuery: vi.fn(),
    useSubscription: vi.fn(),
  };
});

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useParams: () => ({ id: "camp-1" }) };
});

vi.mock("../lib/diceRollSound", () => ({
  playDiceRollSound: vi.fn(),
  unlockDiceRollAudio: vi.fn(),
}));

const CURRENT_USER_ID = "user-1";

const members = [
  {
    userId: CURRENT_USER_ID,
    role: "PLAYER",
    user: { id: CURRENT_USER_ID, displayName: "player" },
  },
];

function makeSession(id: string, sessionNumber: number, status: string) {
  return { id, sessionNumber, date: "2026-06-01T00:00:00.000Z", status };
}

function makeRoll(
  id: string,
  sessionId: string | null,
  sessionNumber = 0,
): DiceRollRow {
  return {
    id,
    sessionId,
    session: sessionId ? { id: sessionId, sessionNumber } : null,
    rollerUserId: CURRENT_USER_ID,
    roller: {
      userId: CURRENT_USER_ID,
      user: { id: CURRENT_USER_ID, displayName: "player" },
    },
    entityId: null,
    entity: null,
    label: null,
    kind: null,
    metadataJson: null,
    groups: [{ sides: 10, count: 1, sign: 1, results: [5] }],
    modifier: 0,
    total: 5,
    createdAt: "2026-06-01T00:00:00.000Z",
  };
}

function setupMocks({
  sessions = [] as ReturnType<typeof makeSession>[],
  page = {
    rolls: [],
    hasMore: false,
    nextBefore: null,
  } as {
    rolls: ReturnType<typeof makeRoll>[];
    hasMore: boolean;
    nextBefore?: string | null;
  },
  liveRolls = undefined as ReturnType<typeof makeRoll>[] | undefined,
  characters = [] as { id: string; name: string; ownerUserId: string | null }[],
  // Which of the two identity queries is still in flight. Worth being able to
  // express: an unresolved query and an empty result carry the same values,
  // and telling them apart is the whole of the character-notice fix below.
  meFetching = false,
  charactersFetching = false,
  memberRole = "PLAYER",
  rollDice = vi
    .fn()
    .mockResolvedValue({ data: { rollDice: { id: "new-roll" } } }),
} = {}) {
  // Each result tuple is built once here, not inside the mockImplementation
  // closure below — a real urql `useQuery`/`useSubscription` only hands
  // back a new `data` object reference when genuinely new data arrives, not
  // on every unrelated re-render. Rebuilding the wrapper object on every
  // invocation would make DiceRollsWindow's adjust-during-render page-merge
  // logic see a "new" page on every render and loop forever (see MapsWindow
  // .test.tsx for the same note on the same underlying mocking pitfall).
  const meResult = {
    // An in-flight query has no data yet, which is exactly what made the
    // notice's condition true for everyone on first paint.
    data: meFetching
      ? undefined
      : { me: { id: CURRENT_USER_ID, email: "player@example.com" } },
    fetching: meFetching,
    stale: false,
  };
  const campaignResult = {
    data: {
      campaign: {
        id: "camp-1",
        name: "Campaign",
        members: members.map((member) => ({ ...member, role: memberRole })),
      },
    },
    fetching: false,
    stale: false,
  };
  const characterResult = {
    data: charactersFetching ? undefined : { entities: characters },
    fetching: charactersFetching,
    stale: false,
  };
  const sessionsResult = { data: { sessions }, fetching: false, stale: false };
  const pageResult = {
    data: { campaignDiceRolls: page },
    fetching: false,
    stale: false,
  };
  const reexecutePageQuery = vi.fn();
  const liveResult = { data: liveRolls, fetching: false, stale: false };

  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MeDocument) {
      return [meResult, vi.fn()];
    }
    if (args.query === CampaignDocument) {
      return [campaignResult, vi.fn()];
    }
    if (args.query === CharacterOptionsDocument) {
      return [characterResult, vi.fn()];
    }
    if (args.query === SessionsDocument) {
      return [sessionsResult, vi.fn()];
    }
    if (args.query === CampaignDiceRollsDocument) {
      return [pageResult, reexecutePageQuery];
    }

    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useSubscription).mockImplementation(((args: { query: unknown }) => {
    if (args.query === OnCampaignDiceRolledDocument) {
      return [liveResult, vi.fn()];
    }

    throw new Error("Unexpected subscription in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === RollDiceDocument) {
      return [{ fetching: false, error: undefined, stale: false }, rollDice];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  return { rollDice, reexecutePageQuery };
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
        <DiceRollsWindow />
      </MemoryRouter>
    </WindowChromeContext.Provider>,
  );
  return chromeApi;
}

describe("DiceRollsWindow", () => {
  it("offers an Observer no roll composer — rollDice would refuse them", () => {
    setupMocks({ memberRole: "OBSERVER" });
    renderWindow();

    expect(screen.queryByLabelText("Roll command")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Roll" }),
    ).not.toBeInTheDocument();
  });

  it("shows no active session when nothing is IN_PROGRESS", () => {
    setupMocks({
      sessions: [
        makeSession("sess-1", 1, "FINALIZED"),
        makeSession("sess-2", 2, "NEW"),
      ],
    });
    renderWindow();

    expect(
      screen.getByText(
        "No active session — this roll won't be attached to a session.",
      ),
    ).toBeInTheDocument();
  });

  it("shows the live session as the roll target", () => {
    setupMocks({
      sessions: [
        makeSession("sess-1", 1, "FINALIZED"),
        makeSession("sess-2", 2, "IN_PROGRESS"),
      ],
    });
    renderWindow();

    expect(
      screen.getByText("Rolling into Session #2 (live)"),
    ).toBeInTheDocument();
  });

  it("targets the highest-numbered session when more than one is IN_PROGRESS", () => {
    setupMocks({
      sessions: [
        makeSession("sess-1", 1, "IN_PROGRESS"),
        makeSession("sess-3", 3, "IN_PROGRESS"),
        makeSession("sess-2", 2, "IN_PROGRESS"),
      ],
    });
    renderWindow();

    expect(
      screen.getByText("Rolling into Session #3 (live)"),
    ).toBeInTheDocument();
  });

  it("submits a roll with no sessionId when there is no active session", async () => {
    const { rollDice } = setupMocks({
      sessions: [makeSession("sess-1", 1, "NEW")],
    });
    const user = userEvent.setup();
    renderWindow();

    await user.type(screen.getByLabelText("Roll command"), "2d6");
    await user.click(screen.getByRole("button", { name: "Roll" }));

    expect(rollDice).toHaveBeenCalledWith({
      input: expect.objectContaining({
        campaignId: "camp-1",
        sessionId: undefined,
      }),
    });
  });

  it("submits a roll for the character picked in the searchable Character field", async () => {
    const { rollDice } = setupMocks({
      sessions: [makeSession("sess-1", 1, "NEW")],
      characters: [
        { id: "char-1", name: "Theo Vance", ownerUserId: CURRENT_USER_ID },
        { id: "char-2", name: "Sister Agnes", ownerUserId: CURRENT_USER_ID },
      ],
    });
    const user = userEvent.setup();
    renderWindow();

    const picker = screen.getByLabelText("Character");
    await user.click(picker);
    await user.click(screen.getByRole("option", { name: "Sister Agnes" }));
    await user.type(screen.getByLabelText("Roll command"), "2d6");
    await user.click(screen.getByRole("button", { name: "Roll" }));

    expect(rollDice).toHaveBeenCalledWith({
      input: expect.objectContaining({ entityId: "char-2" }),
    });
  });

  it("submits a roll targeting the active session's id", async () => {
    const { rollDice } = setupMocks({
      sessions: [makeSession("sess-2", 2, "IN_PROGRESS")],
    });
    const user = userEvent.setup();
    renderWindow();

    await user.type(screen.getByLabelText("Roll command"), "2d6");
    await user.click(screen.getByRole("button", { name: "Roll" }));

    expect(rollDice).toHaveBeenCalledWith({
      input: expect.objectContaining({
        campaignId: "camp-1",
        sessionId: "sess-2",
      }),
    });
  });

  it("keeps the next command typed while a roll is in flight", async () => {
    let land: (result: unknown) => void = () => {};
    setupMocks({
      rollDice: vi.fn(
        () =>
          new Promise((resolve) => {
            land = resolve;
          }),
      ) as never,
    });
    const user = userEvent.setup();
    renderWindow();
    const command = screen.getByLabelText("Roll command");

    await user.type(command, "1d20{Enter}");
    await user.clear(command);
    await user.type(command, "2d6+3");
    await act(async () => land({ data: { rollDice: { id: "r1" } } }));

    expect(command).toHaveValue("2d6+3");
  });

  it("shows an empty state when there are no rolls", () => {
    setupMocks();
    renderWindow();

    expect(screen.getByText("No rolls yet.")).toBeInTheDocument();
  });

  it("renders a session tag per roll and merges a live push into the feed", () => {
    setupMocks({
      sessions: [makeSession("sess-1", 1, "FINALIZED")],
      page: {
        rolls: [makeRoll("roll-1", "sess-1", 1)],
        hasMore: false,
      },
      liveRolls: [makeRoll("roll-2", null)],
    });
    renderWindow();

    expect(screen.getByText("Session #1")).toBeInTheDocument();
    expect(screen.getByText("No session")).toBeInTheDocument();
  });

  // Two rolls in the same millisecond — a Storyteller rolling for a horde,
  // an initiative pass. Their order must not depend on which of the page and
  // the live push happened to reach the merge Map first, or the feed
  // reshuffles under the reader on the next refetch.
  it("orders rolls sharing a timestamp deterministically", () => {
    const older = { ...makeRoll("roll-aaa", null), total: 3 };
    const newer = { ...makeRoll("roll-zzz", null), total: 9 };

    setupMocks({ page: { rolls: [older, newer], hasMore: false } });
    renderWindow();
    const firstPass = screen
      .getAllByText(/^[39]$/)
      .map((node) => node.textContent);
    cleanup();

    // Same two rolls, opposite arrival order.
    setupMocks({ page: { rolls: [newer, older], hasMore: false } });
    renderWindow();
    const secondPass = screen
      .getAllByText(/^[39]$/)
      .map((node) => node.textContent);

    expect(secondPass).toEqual(firstPass);
  });

  // Keyed by the roll's KIND, not by who rolled it: the second row here is
  // an ad hoc roll against the same character, and gets its plain note.
  it("renders a plugin's dice-log badge for a roll of a kind it declares, falling back to the plain note otherwise", async () => {
    setupMocks({
      page: {
        rolls: [
          {
            ...makeRoll("roll-1", null),
            entityId: "inv-1",
            entity: { id: "inv-1", name: "Theo Vance", type: "Wayfarer" },
            label: null,
            kind: "lanternfall:skillCheck",
            metadataJson: JSON.stringify({
              attribute: "wits",
              rating: 3,
              difficulty: 12,
              spentLight: false,
            }),
            groups: [{ sides: 10, count: 2, sign: 1, results: [5, 6] }],
            modifier: 3,
            total: 14,
          },
          {
            ...makeRoll("roll-2", null),
            entityId: "inv-1",
            entity: { id: "inv-1", name: "Theo Vance", type: "Wayfarer" },
            label: "3d6 damage",
            kind: null,
            metadataJson: null,
          },
        ],
        hasMore: false,
      },
    });
    renderWindow();

    // The host's own badge renders first (it is the Suspense fallback for
    // the plugin's lazily-loaded row), then the plugin's component replaces
    // it.
    expect(await screen.findByText("Wits")).toBeInTheDocument();
    expect(
      await screen.findByText("14 against 12 — Success"),
    ).toBeInTheDocument();
    expect(screen.getByText("3d6 damage")).toBeInTheDocument();
  });

  it("requests the next older page once the user scrolls near the bottom", async () => {
    setupMocks({
      page: {
        rolls: [makeRoll("roll-1", null)],
        hasMore: true,
        nextBefore: "2026-06-01T00:00:00.000Z|roll-1",
      },
    });
    renderWindow();

    const scrollArea = document.querySelector(
      "[class*='scrollArea']",
    ) as HTMLElement;
    Object.defineProperty(scrollArea, "scrollHeight", { value: 1000 });
    Object.defineProperty(scrollArea, "clientHeight", { value: 300 });
    scrollArea.scrollTop = 800;
    scrollArea.dispatchEvent(new Event("scroll", { bubbles: true }));

    await waitFor(() => {
      const calls = vi
        .mocked(useQuery)
        .mock.calls.filter(
          (call) =>
            (call[0] as { query: unknown }).query === CampaignDiceRollsDocument,
        );
      const lastVariables = calls.at(-1)?.[0] as {
        variables: { before?: string };
      };
      expect(lastVariables.variables.before).toBe(
        "2026-06-01T00:00:00.000Z|roll-1",
      );
    });
  });

  // Rolls already on screen were filtered when they arrived; a session going
  // PRIVATE or an NPC going Storyteller-only has to take them away, so the
  // feed re-reads on those pings and the fresh page replaces the live rolls.
  it("re-reads the feed on a SESSION change and drops live rolls the fresh page doesn't hold", async () => {
    const live = { ...makeRoll("roll-live", null), label: "Live roll" };
    const paged = { ...makeRoll("roll-paged", null), label: "Paged roll" };
    const { reexecutePageQuery } = setupMocks({
      page: { rolls: [paged], hasMore: false, nextBefore: null },
      liveRolls: [live],
    });
    const chromeApi = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    const tree = (value: LiveUpdatesValue) => (
      <LiveUpdatesContext.Provider value={value}>
        <WindowChromeContext.Provider value={chromeApi}>
          <MemoryRouter>
            <DiceRollsWindow />
          </MemoryRouter>
        </WindowChromeContext.Provider>
      </LiveUpdatesContext.Provider>
    );
    const { rerender } = render(tree({ seq: 0, changes: [] }));

    expect(screen.getByText("Live roll")).toBeInTheDocument();

    rerender(
      tree({
        seq: 1,
        changes: [
          {
            seq: 1,
            resource: "SESSION",
            action: "UPDATED",
            id: "sess-1",
            actorUserId: "storyteller",
          },
        ],
      }),
    );

    await waitFor(() => {
      expect(reexecutePageQuery).toHaveBeenCalledWith({
        requestPolicy: "network-only",
      });
    });
    expect(screen.queryByText("Live roll")).toBeNull();
    expect(screen.getByText("Paged roll")).toBeInTheDocument();
  });

  // A page can come back empty while older rolls exist (a long run of rolls
  // this viewer can't see), and an empty list never scrolls — the button is
  // the way past it, and it pages from the server's cursor, not a roll.
  it("offers Load older rolls on an empty page that has more, paging from nextBefore", async () => {
    setupMocks({
      page: {
        rolls: [],
        hasMore: true,
        nextBefore: "2026-05-01T00:00:00.000Z|hidden-9",
      },
    });
    const user = userEvent.setup();
    renderWindow();

    expect(screen.queryByText("No rolls yet.")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Load older rolls" }));

    await waitFor(() => {
      const calls = vi
        .mocked(useQuery)
        .mock.calls.filter(
          (call) =>
            (call[0] as { query: unknown }).query === CampaignDiceRollsDocument,
        );
      const lastVariables = calls.at(-1)?.[0] as {
        variables: { before?: string };
      };
      expect(lastVariables.variables.before).toBe(
        "2026-05-01T00:00:00.000Z|hidden-9",
      );
    });
  });
});

// The notice that tells a player no character is linked to their account.
//
// It had no coverage at all, and the bug it grew was a loading race rather
// than a logic error: `characters.length === 0` is equally true of "you own
// nothing" and "the query has not answered yet", so every player saw it on
// first paint — including the ones who did own a character, for whom it was
// simply wrong.
describe("the no-character notice", () => {
  const NOTICE = /No character is linked to your account/;

  const ownedCharacter = {
    id: "entity-1",
    name: "Alice",
    ownerUserId: CURRENT_USER_ID,
  };

  beforeEach(() => {
    window.localStorage.clear();
  });

  it("shows for a player who owns no character", async () => {
    setupMocks();
    renderWindow();

    expect(await screen.findByText(NOTICE)).toBeTruthy();
  });

  it("stays hidden while the character query is still in flight", () => {
    setupMocks({ charactersFetching: true });
    renderWindow();

    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  // The other half of the same race: filterRollableCharacters matches on
  // ownerUserId === currentUserId, so until `me` resolves the list is empty
  // however many characters the player actually owns.
  it("stays hidden while the viewer's identity is still in flight", () => {
    setupMocks({ meFetching: true, characters: [ownedCharacter] });
    renderWindow();

    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it("stays hidden for a player who does own a character", () => {
    setupMocks({ characters: [ownedCharacter] });
    renderWindow();

    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it("can be dismissed, and stays dismissed on the next open", async () => {
    const user = userEvent.setup();
    setupMocks();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Dismiss this notice" }),
    );
    expect(screen.queryByText(NOTICE)).toBeNull();

    cleanup();
    setupMocks();
    renderWindow();

    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  // Per campaign, not globally: being a character-less observer at one table
  // says nothing about the next.
  it("is dismissed per campaign", async () => {
    const user = userEvent.setup();
    setupMocks();
    renderWindow();
    await user.click(
      screen.getByRole("button", { name: "Dismiss this notice" }),
    );

    expect(
      JSON.parse(
        window.localStorage.getItem(
          "campaignos:diceRolls.characterNoticeDismissed",
        ) ?? "{}",
      ),
    ).toEqual({ "camp-1": true });
  });
});

describe("DiceRollsWindow — a page that fails to load", () => {
  it("keeps the rolls it has and offers a retry", async () => {
    setupMocks({ liveRolls: [{ ...makeRoll("r1", null), total: 77 }] });
    const reexecute = failQuery(CampaignDiceRollsDocument);
    renderWindow();

    expect(screen.getByText("77")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reexecute).toHaveBeenCalledTimes(1);
  });
});
