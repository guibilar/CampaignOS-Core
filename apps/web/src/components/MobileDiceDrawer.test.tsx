import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery, useSubscription } from "urql";

import { MobileDiceDrawer } from "./MobileDiceDrawer";
import { describeRoll, DICE_LOG_COMPONENTS } from "../lib/pluginUI";
import type { DiceRollRow } from "./DiceRollsWindow";
import {
  CampaignDiceRollsDocument,
  CharacterOptionsDocument,
  MeDocument,
  OnCampaignDiceRolledDocument,
  SessionsDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return {
    ...actual,
    useQuery: vi.fn(),
    useMutation: vi.fn(),
    useSubscription: vi.fn(),
  };
});

// Passthrough by default — the rows below are plain unkinded rolls, which the
// real describeRoll answers null for. The registry is emptied so a test can
// register a stand-in plugin renderer without naming a concrete plugin.
vi.mock("../lib/pluginUI", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/pluginUI")>();
  return {
    ...actual,
    describeRoll: vi.fn(actual.describeRoll),
    DICE_LOG_COMPONENTS: {} as Record<string, unknown>,
  };
});

function makeRoll(
  id: string,
  overrides: Partial<DiceRollRow> = {},
): DiceRollRow {
  return {
    id,
    sessionId: null,
    session: null,
    rollerUserId: "user-1",
    roller: {
      userId: "user-1",
      user: { id: "user-1", displayName: "wren" },
    },
    entityId: null,
    entity: null,
    label: null,
    kind: null,
    metadataJson: null,
    groups: [{ sides: 6, count: 2, sign: 1, results: [3, 4] }],
    modifier: 0,
    total: 7,
    createdAt: "2026-07-30T20:00:00.000Z",
    ...overrides,
  };
}

interface CharacterOption {
  id: string;
  name: string;
  ownerUserId: string | null;
}

function setupMocks({
  rolls = [] as DiceRollRow[],
  pushedRoll = undefined as DiceRollRow | undefined,
  fetching = false,
  error = undefined as
    { message: string; graphQLErrors: unknown[] } | undefined,
  characters = [] as CharacterOption[],
  sessions = [] as Array<{ id: string; sessionNumber: number; status: string }>,
  rollFetching = false,
  rollError = undefined as
    { message: string; graphQLErrors: unknown[] } | undefined,
} = {}) {
  // Built once, not inside the mockImplementation closures below — a real
  // urql useQuery/useSubscription only hands back a new `data` object
  // reference when genuinely new data arrives, not on every unrelated
  // re-render. Rebuilding the wrapper object on every invocation would make
  // MobileDiceDrawer's adjust-during-render merge logic see a "new" page
  // on every render and loop forever (same pitfall DiceRollsWindow.test.tsx
  // documents for the same underlying component).
  const queryResult = {
    data: { campaignDiceRolls: { rolls, hasMore: false } },
    fetching,
    error,
    stale: false,
  };
  const meResult = {
    data: { me: { id: "user-1", email: "me@example.com" } },
    fetching: false,
    stale: false,
  };
  const charactersResult = {
    data: { entities: characters },
    fetching: false,
    stale: false,
  };
  const sessionsResult = {
    data: { sessions },
    fetching: false,
    stale: false,
  };
  // The accumulated array useCampaignDiceFeed's reducer produces — a mocked
  // useSubscription bypasses the reducer, so the mock supplies its output
  // shape directly (same convention as DiceRollsWindow.test.tsx's
  // liveRolls).
  const subscriptionResult = {
    data: pushedRoll ? [pushedRoll] : undefined,
    fetching: false,
    stale: false,
  };

  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === CampaignDiceRollsDocument) {
      return [queryResult, vi.fn()];
    }
    if (args.query === MeDocument) {
      return [meResult, vi.fn()];
    }
    if (args.query === CharacterOptionsDocument) {
      return [charactersResult, vi.fn()];
    }
    if (args.query === SessionsDocument) {
      return [sessionsResult, vi.fn()];
    }
    throw new Error("Unexpected query in test");
  }) as never);

  const rollDice = vi
    .fn()
    .mockResolvedValue({ data: { rollDice: { id: "new" } } });
  vi.mocked(useMutation).mockImplementation((() => [
    { fetching: rollFetching, error: rollError, stale: false },
    rollDice,
  ]) as never);

  vi.mocked(useSubscription).mockImplementation(((args: { query: unknown }) => {
    if (args.query === OnCampaignDiceRolledDocument) {
      return [subscriptionResult, vi.fn()];
    }
    throw new Error("Unexpected subscription in test");
  }) as never);

  return { rollDice };
}

function renderDrawer(
  overrides: Partial<Parameters<typeof MobileDiceDrawer>[0]> = {},
) {
  const props = {
    campaignId: "camp-1",
    open: true,
    onClose: vi.fn(),
    role: "PLAYER" as const,
    ...overrides,
  };
  render(<MobileDiceDrawer {...props} />);
  return props;
}

beforeEach(() => {
  vi.clearAllMocks();
  // clearAllMocks leaves implementations in place, so a test that stubs a
  // described roll would otherwise describe every later test's rolls too.
  // mockReset restores the passthrough vi.fn(actual.describeRoll) above.
  vi.mocked(describeRoll).mockReset();
  for (const key of Object.keys(DICE_LOG_COMPONENTS)) {
    delete (DICE_LOG_COMPONENTS as Record<string, unknown>)[key];
  }
});

describe("MobileDiceDrawer", () => {
  it("offers an Observer no quick-roll dice — rollDice would refuse them", () => {
    setupMocks({ rolls: [] });
    renderDrawer({ role: "OBSERVER" });

    expect(
      screen.queryByRole("button", { name: "d20" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("No rolls yet.")).toBeInTheDocument();
  });

  it("shows an empty state with no rolls", () => {
    setupMocks({ rolls: [] });
    renderDrawer();

    expect(screen.getByText("No rolls yet.")).toBeInTheDocument();
  });

  it("lists rolls newest-first as given by the query", () => {
    setupMocks({
      rolls: [makeRoll("r1"), makeRoll("r2", { label: "Keen Eyes" })],
    });
    renderDrawer();

    expect(
      screen.getByRole("dialog", { name: "Dice Rolls" }),
    ).toBeInTheDocument();
    expect(screen.getByText("2d6")).toBeInTheDocument();
    expect(screen.getByText("Keen Eyes")).toBeInTheDocument();
    expect(screen.getAllByText("wren")).toHaveLength(2);
  });

  it("shows the entity a roll was made as", () => {
    setupMocks({
      rolls: [
        makeRoll("r1", {
          entity: { id: "e1", name: "Jonah Ashcroft", type: "Wayfarer" },
        }),
      ],
    });
    renderDrawer();

    expect(screen.getByText("as Jonah Ashcroft")).toBeInTheDocument();
  });

  it("prepends a roll delivered live via the subscription", () => {
    setupMocks({
      rolls: [makeRoll("r1")],
      pushedRoll: makeRoll("r2", { total: 42 }),
    });
    renderDrawer();

    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByText("7")).toBeInTheDocument();
  });

  it("does not duplicate a live roll already present in the page", () => {
    const roll = makeRoll("r1");
    setupMocks({ rolls: [roll], pushedRoll: roll });
    renderDrawer();

    expect(screen.getAllByText("wren")).toHaveLength(1);
  });

  it("shows an error message when the query fails", () => {
    setupMocks({ error: { message: "boom", graphQLErrors: [] } });
    renderDrawer();

    expect(screen.getByText("boom")).toBeInTheDocument();
  });

  it("closes via the close button", async () => {
    const user = userEvent.setup();
    setupMocks();
    const { onClose } = renderDrawer();

    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes via the backdrop", async () => {
    const user = userEvent.setup();
    setupMocks();
    const { onClose } = renderDrawer();

    const backdrop = document.querySelector('[aria-hidden="true"]');
    expect(backdrop).not.toBeNull();
    await user.click(backdrop as Element);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("pauses the queries and subscription until opened for the first time", () => {
    setupMocks();
    renderDrawer({ open: false });

    for (const call of vi.mocked(useQuery).mock.calls) {
      expect(call[0]).toMatchObject({ pause: true });
    }
    expect(vi.mocked(useSubscription).mock.calls[0][0]).toMatchObject({
      pause: true,
    });
  });

  describe("quick-roll strip", () => {
    it("rolls a single die of the tapped size", async () => {
      const user = userEvent.setup();
      const { rollDice } = setupMocks();
      renderDrawer();

      await user.click(screen.getByRole("button", { name: "d20" }));

      expect(rollDice).toHaveBeenCalledWith({
        input: {
          campaignId: "camp-1",
          sessionId: undefined,
          groups: [{ sides: 20, count: 1, sign: 1 }],
          entityId: undefined,
        },
      });
    });

    it("attaches the roll to the live session when one is in progress", async () => {
      const user = userEvent.setup();
      const { rollDice } = setupMocks({
        sessions: [
          { id: "s1", sessionNumber: 1, status: "FINALIZED" },
          { id: "s2", sessionNumber: 2, status: "IN_PROGRESS" },
        ],
      });
      renderDrawer();

      expect(screen.getByText("→ Session #2 (live)")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "d100" }));

      expect(rollDice).toHaveBeenCalledWith({
        input: expect.objectContaining({ sessionId: "s2" }),
      });
    });

    it("defaults a player's roll to their own character", async () => {
      const user = userEvent.setup();
      const { rollDice } = setupMocks({
        characters: [
          { id: "char-1", name: "Xanthe", ownerUserId: "user-1" },
          { id: "char-2", name: "Someone Else", ownerUserId: "user-2" },
        ],
      });
      renderDrawer({ role: "PLAYER" });

      await user.click(screen.getByRole("button", { name: "d6" }));

      expect(rollDice).toHaveBeenCalledWith({
        input: expect.objectContaining({ entityId: "char-1" }),
      });
    });

    it("defaults a storyteller's roll to no character", async () => {
      const user = userEvent.setup();
      const { rollDice } = setupMocks({
        characters: [{ id: "char-1", name: "Xanthe", ownerUserId: "user-1" }],
      });
      renderDrawer({ role: "STORYTELLER" });

      await user.click(screen.getByRole("button", { name: "d6" }));

      expect(rollDice).toHaveBeenCalledWith({
        input: expect.objectContaining({ entityId: undefined }),
      });
    });

    it("disables the dice while a roll is in flight", () => {
      setupMocks({ rollFetching: true });
      renderDrawer();

      expect(screen.getByRole("button", { name: "d20" })).toBeDisabled();
    });

    it("surfaces a roll error above the log", () => {
      setupMocks({ rollError: { message: "nope", graphQLErrors: [] } });
      renderDrawer();

      expect(screen.getByText("nope")).toBeInTheDocument();
    });

    it("opens the full app from the header affordance", async () => {
      const user = userEvent.setup();
      setupMocks();
      const onOpenApp = vi.fn();
      renderDrawer({ onOpenApp });

      await user.click(
        screen.getByRole("button", { name: "Open Dice Rolls app" }),
      );

      expect(onOpenApp).toHaveBeenCalledTimes(1);
    });
  });

  describe("dice chips", () => {
    it("renders a chip per die", () => {
      setupMocks({
        rolls: [
          makeRoll("r1", {
            groups: [{ sides: 6, count: 2, sign: 1, results: [3, 6] }],
          }),
        ],
      });
      renderDrawer();

      expect(screen.getByText("3")).toBeInTheDocument();
      expect(screen.getByText("6")).toBeInTheDocument();
    });

    it("truncates long rolls with a static marker", () => {
      setupMocks({
        rolls: [
          makeRoll("r1", {
            groups: [
              {
                sides: 10,
                count: 14,
                sign: 1,
                results: [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5, 6, 7],
              },
            ],
            total: 71,
          }),
        ],
      });
      renderDrawer();

      expect(screen.getByText("+4 more")).toBeInTheDocument();
      // A marker, not the window's expandable button.
      expect(
        screen.queryByRole("button", { name: "+4 more" }),
      ).not.toBeInTheDocument();
    });
  });

  // The shade used to build its own line out of describeRoll, so a plugin's
  // registered dice-log component rendered on the desktop and nowhere else,
  // and the two surfaces could word the same roll differently. Both now go
  // through RollLabel.
  describe("roll labels", () => {
    it("shows the host's badge for a kind whose plugin ships no renderer", () => {
      vi.mocked(describeRoll).mockReturnValue({
        kind: "some-system:boutOfMadness",
        metadata: {},
        description: {
          summary: "Lamp Gutters",
          tier: "fumble",
          detail: "Paranoia",
        },
      });
      setupMocks({ rolls: [makeRoll("r1")] });
      renderDrawer();

      expect(screen.getByText("Lamp Gutters")).toBeInTheDocument();
      expect(screen.getByText("Paranoia")).toBeInTheDocument();
      expect(screen.getByText("Fumble")).toBeInTheDocument();
    });

    it("renders a plugin's own dice-log component when it registered one", () => {
      vi.mocked(describeRoll).mockReturnValue({
        kind: "some-system:skillCheck",
        metadata: { skillName: "Keen Eyes" },
        description: { summary: "Keen Eyes", tier: "success", detail: "65%" },
      });
      (DICE_LOG_COMPONENTS as Record<string, unknown>)[
        "some-system:skillCheck"
      ] = ({ roll }: { roll: { metadata: { skillName: string } } }) => (
        <p>plugin row: {roll.metadata.skillName}</p>
      );

      setupMocks({ rolls: [makeRoll("r1")] });
      renderDrawer();

      expect(screen.getByText("plugin row: Keen Eyes")).toBeInTheDocument();
    });
  });
});
