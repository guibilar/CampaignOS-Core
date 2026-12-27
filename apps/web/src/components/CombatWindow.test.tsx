import { failQuery } from "../lib/failQueryStub";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery, useSubscription } from "urql";

import { findCombatPlugin, KNOWN_PLUGINS } from "@campaignos/plugin-runtime";

import { CombatWindow } from "./CombatWindow";
import { LiveUpdatesContext } from "../lib/LiveUpdatesContext";
import type { LiveUpdatesValue } from "../lib/LiveUpdatesContext";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import {
  AdvanceCampaignTimerRoundDocument,
  CampaignDocument,
  CampaignTimersDocument,
  SessionsDocument,
  CombatantsDocument,
  MeDocument,
  MutatePluginStateDocument,
  OnCampaignTimerChangedDocument,
  OnPluginStateChangedDocument,
  PluginStateDocument,
  ResetCampaignTimerDocument,
  RollDiceDocument,
  StartCampaignTimerDocument,
  UpdateEntityDocument,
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

// The window looks a combatant card up by entity type in this registry. Stub
// it so these tests exercise CombatWindow's own shell — roster, turn order,
// dispatch — rather than any one plugin's card. `Wayfarer` gets a card,
// `Bandit` deliberately gets none so the no-card fallback path is covered.
const cardProps = vi.fn();
// The plugin id `Wayfarer` belongs to in these fixtures — matched
// against setupMocks' `systemId` the same way EntityService's real
// campaign-system gate compares Campaign.systemId to a plugin's manifest id.
const WAYFARER_PLUGIN_ID = "lanternfall";
// A second combat-capable system, appended to the real registry below, so a
// campaign can declare a system that has combat but doesn't own the
// Wayfarer type — combat is resolved from the campaign's own system, so
// the "different system" case needs one that still drives the window.
const OTHER_COMBAT_SYSTEM_ID = "other-combat";
// The other system rolls initiative — once per combatant, through the host's
// rollDice — so the host's half of that (which entity a roll is filed under)
// is reachable from a test. The real installed system sorts without rolling.
vi.mock("@campaignos/plugin-runtime", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@campaignos/plugin-runtime")>();
  const other = {
    manifest: { id: "other-combat", name: "Other", version: "1.0.0" },
    combat: {
      stateKey: "combatEncounter",
      async computeTurnOrder(ctx: {
        combatants: Array<{ combatantId: string; entityId: string }>;
        rollDice: (entityId: string, input: unknown) => Promise<unknown>;
      }) {
        for (const c of ctx.combatants) {
          await ctx.rollDice(c.entityId, {
            groups: [{ count: 1, sides: 10 }],
            modifier: 0,
            label: "Initiative",
          });
        }
        return ctx.combatants.map((c) => c.combatantId);
      },
    },
  };
  return { ...actual, KNOWN_PLUGINS: [...actual.KNOWN_PLUGINS, other] };
});
const sceneProps = vi.fn();
vi.mock("../lib/pluginUI", () => ({
  // Only the other system has a scene, so every other test runs without one.
  COMBAT_SCENE_COMPONENTS: {
    "other-combat": (props: Record<string, unknown>) => {
      sceneProps(props);
      if (props.encounterId === "enc-broken") throw new Error("no WebGL");
      return <div data-testid="combat-scene" />;
    },
  },
  COMBATANT_CARD_COMPONENTS: {
    Wayfarer: (props: Record<string, unknown>) => {
      cardProps(props);
      return (
        <div data-testid="combatant-card">card:{String(props.combatantId)}</div>
      );
    },
  },
  // Mirrors the real findEntityExtension's contract: undefined systemId
  // stays unscoped (matches these fixtures' pre-systemId campaign data), a
  // set systemId must match the type's owning plugin.
  findEntityExtension: (entityType: string, systemId?: string | null) =>
    entityType === "Wayfarer" &&
    (systemId === undefined || systemId === WAYFARER_PLUGIN_ID)
      ? { entityType, category: "CHARACTER", fields: [] }
      : undefined,
}));

const CURRENT_USER_ID = "user-1";

// The real registration — these tests run against whichever system is
// installed rather than a stub, so a turn-order rule that stopped being
// reachable through the extension point would fail them.
const COMBAT_PLUGIN = findCombatPlugin(KNOWN_PLUGINS, WAYFARER_PLUGIN_ID);

interface TestCombatant {
  id: string;
  name: string;
  type: string;
  extensionValues: Record<string, unknown>;
}

function combatant(
  id: string,
  name: string,
  type: string,
  extensionValues: Record<string, unknown> = {},
  // The server-computed sheet gate — true here because most tests view as a
  // writer; the redaction test overrides it to model a player's read.
  canViewSheet = true,
): TestCombatant {
  return {
    id,
    name,
    type,
    ownerUserId: null,
    extensionValues,
    canViewSheet,
  } as TestCombatant;
}

interface ParticipantOptions {
  combatantId?: string;
  entityType?: string;
  label?: string;
  tracking?: "SHEET" | "INSTANCE";
  overrides?: Record<string, unknown>;
  vitalsVisibility?: string;
  vitalsBand?: string | null;
  state?: Record<string, unknown>;
}

// One participant of the shared encounter blob, as the window (opaquely)
// parses it. combatantId defaults to entityId, matching how a lone,
// singly-spawned SHEET-tracked combatant is seeded in these fixtures — same
// simplification the real seed data (seed.ts) uses.
function participant(entityId: string, opts: ParticipantOptions = {}) {
  return {
    combatantId: opts.combatantId ?? entityId,
    entityId,
    entityType: opts.entityType ?? "NPC",
    label: opts.label ?? "",
    tracking: opts.tracking ?? "SHEET",
    overrides: opts.overrides ?? {},
    vitalsVisibility: opts.vitalsVisibility ?? "VISIBLE",
    vitalsBand: opts.vitalsBand ?? null,
    // Opaque to the window — whatever the active system put there.
    state: opts.state ?? {
      conditions: [],
      delayedAction: null,
      weaponReady: {},
      actionsThisTurn: [],
    },
  };
}

function encounterJson({
  round = 1,
  currentIndex = 0,
  participants = [] as ReturnType<typeof participant>[],
  pendingReaction = null as unknown,
  spawnCounts = {} as Record<string, number>,
  maskStyle = "BAND",
} = {}) {
  return JSON.stringify({
    id: "enc-1",
    campaignId: "camp-1",
    round,
    currentIndex,
    participants,
    pendingReaction,
    spawnCounts,
    maskStyle,
    updatedAt: "2026-06-01T00:00:00.000Z",
  });
}

function setupMocks({
  role = "STORYTELLER",
  combatMode = "AUTOMATED",
  combatants = [] as TestCombatant[],
  // The `pluginState` query's value. `undefined` means the query has no data.
  queriedState = null as string | null,
  // A live `pluginStateChanged` event, if one has arrived at all. `undefined`
  // means none has; `{ state: null }` means "combat just ended".
  liveState = undefined as { state: string | null } | undefined,
  mutateResult = { error: undefined } as {
    error?: { message: string };
    data?: { mutatePluginState: { state: string | null } };
  },
  // The campaign's round clock, if it has one. Null (the default) is the
  // no-timer table: every timer call below must then be a no-op, and combat
  // must behave exactly as it did before the feature existed.
  roundTimer = null as { id: string; startedAt?: string | null } | null,
  // The campaign's declared system. Combat is resolved from it (a campaign
  // with no system has no combat), so the default is the real system that
  // provides combat and owns the Wayfarer card.
  systemId = WAYFARER_PLUGIN_ID as string | null | undefined,
  // Members besides the viewer (who is always CURRENT_USER_ID with `role`).
  extraMembers = [] as Array<{
    userId: string;
    role: string;
    displayName: string;
  }>,
  // Each query's own fetching flag; a re-read keeps its data meanwhile.
  combatantsFetching = false,
  stateFetching = false,
  combatantsLoaded = true,
  // The campaign's sessions, for useDiceRoller's live-session lookup.
  sessions = [] as Array<{
    id: string;
    sessionNumber: number;
    status: string;
    visibility?: string;
  }>,
} = {}) {
  const mutatePluginState = vi.fn().mockResolvedValue(mutateResult);
  const advanceTimerRound = vi.fn().mockResolvedValue({ error: undefined });
  const startTimer = vi.fn().mockResolvedValue({ error: undefined });
  const resetTimer = vi.fn().mockResolvedValue({ error: undefined });
  const updateEntity = vi.fn().mockResolvedValue({ error: undefined });
  const rollDice = vi.fn().mockResolvedValue({
    data: { rollDice: { groups: [], total: 7 } },
  });

  // Result tuples are built once, not rebuilt per call — a real urql hook
  // only hands back a new `data` reference when new data actually arrives,
  // and rebuilding it every render loops the memo in this window.
  const sessionsResult = { data: { sessions }, fetching: false, stale: false };
  const meResult = {
    data: { me: { id: CURRENT_USER_ID, email: "gm@example.com" } },
    fetching: false,
    stale: false,
  };
  const campaignResult = {
    data: {
      campaign: {
        id: "camp-1",
        name: "Campaign",
        combatMode,
        systemId,
        members: [
          {
            userId: CURRENT_USER_ID,
            role,
            user: { id: CURRENT_USER_ID, email: "gm@example.com" },
          },
          ...extraMembers.map((member) => ({
            userId: member.userId,
            role: member.role,
            user: { id: member.userId, displayName: member.displayName },
          })),
        ],
      },
    },
    fetching: false,
    stale: false,
  };
  const combatantsResult = {
    data: combatantsLoaded ? { entities: combatants } : undefined,
    fetching: combatantsFetching,
    stale: false,
  };
  const stateResult = {
    data: { pluginState: { state: queriedState } },
    fetching: stateFetching,
    stale: false,
  };
  const liveResult = {
    data: liveState ? { pluginStateChanged: liveState } : undefined,
    fetching: false,
    stale: false,
  };
  const timersResult = {
    data: {
      campaignTimers: roundTimer
        ? [
            {
              id: roundTimer.id,
              campaignId: "camp-1",
              label: "Turn clock",
              mode: "ROUND",
              state: "IDLE",
              durationSeconds: 30,
              elapsedSeconds: 0,
              startedAt: roundTimer.startedAt ?? null,
              roundNumber: 1,
              visibleToPlayers: true,
              autoAdvanceTurn: false,
              serverNow: "2026-06-01T00:00:00.000Z",
            },
          ]
        : [],
    },
    fetching: false,
    stale: false,
  };
  const timerEventResult = { data: undefined, fetching: false, stale: false };

  // Named rather than inline, so a test can assert what the window asks to be
  // re-read and with which request policy.
  const reexecuteCombatants = vi.fn();
  const reexecutePluginState = vi.fn();

  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MeDocument) return [meResult, vi.fn()];
    if (args.query === CampaignDocument) return [campaignResult, vi.fn()];
    if (args.query === CombatantsDocument)
      return [combatantsResult, reexecuteCombatants];
    if (args.query === PluginStateDocument)
      return [stateResult, reexecutePluginState];
    if (args.query === CampaignTimersDocument) return [timersResult, vi.fn()];
    // useDiceRoller's active-session lookup, reached through the
    // per-combatant onRollDice bridge. Combat rolls used to skip it, and so
    // were persisted session-less.
    if (args.query === SessionsDocument) return [sessionsResult, vi.fn()];
    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useSubscription).mockImplementation(((args: { query: unknown }) => {
    if (args.query === OnPluginStateChangedDocument) {
      return [liveResult, vi.fn()];
    }
    if (args.query === OnCampaignTimerChangedDocument) {
      return [timerEventResult, vi.fn()];
    }
    throw new Error("Unexpected subscription in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    const idle = { fetching: false, error: undefined, stale: false };
    if (document === MutatePluginStateDocument)
      return [idle, mutatePluginState];
    if (document === UpdateEntityDocument) return [idle, updateEntity];
    if (document === RollDiceDocument) return [idle, rollDice];
    if (document === AdvanceCampaignTimerRoundDocument)
      return [idle, advanceTimerRound];
    if (document === StartCampaignTimerDocument) return [idle, startTimer];
    if (document === ResetCampaignTimerDocument) return [idle, resetTimer];
    throw new Error("Unexpected mutation in test");
  }) as never);

  return {
    mutatePluginState,
    updateEntity,
    rollDice,
    advanceTimerRound,
    startTimer,
    resetTimer,
    reexecuteCombatants,
    reexecutePluginState,
  };
}

/** A stream sitting at the position implied by its changes. */
function streamOf(changes: LiveUpdatesValue["changes"]): LiveUpdatesValue {
  return { seq: changes.at(-1)?.seq ?? 0, changes };
}

function renderWindow(live: LiveUpdatesValue | null = null) {
  const chrome = {
    setLoading: vi.fn(),
    setOnRefresh: vi.fn(),
    setTitleBarAction: vi.fn(),
    setHasUnsavedChanges: vi.fn(),
  };
  function tree(value: LiveUpdatesValue | null) {
    return (
      <LiveUpdatesContext.Provider value={value}>
        <WindowChromeContext.Provider value={chrome}>
          <MemoryRouter>
            <CombatWindow />
          </MemoryRouter>
        </WindowChromeContext.Provider>
      </LiveUpdatesContext.Provider>
    );
  }
  const view = render(tree(live));

  return {
    ...view,
    chrome,
    /** Push a new position on the campaign's change stream. */
    advance(next: LiveUpdatesValue) {
      view.rerender(tree(next));
    },
  };
}

/** One ENTITY change at position `seq`, as campaignDataChanged would deliver it. */
function entityChange(seq: number): LiveUpdatesValue {
  return {
    seq,
    changes: [
      {
        seq,
        resource: "ENTITY",
        action: "UPDATED",
        id: "e1",
        actorUserId: "someone-else",
      },
    ],
  };
}

/** The parsed `argsJson` of the Nth mutatePluginState call. */
function callArgs(mutate: ReturnType<typeof vi.fn>, index = 0) {
  const call = mutate.mock.calls[index][0];
  return { method: call.method, args: JSON.parse(call.argsJson) };
}

beforeEach(() => {
  cardProps.mockClear();
});

describe("CombatWindow — no active encounter", () => {
  // The server refuses every plugin-state call for a campaign with no system,
  // so the window must not offer a fight it can never drive — it used to
  // fall back to the first plugin with combat and draw the whole picker.
  it("offers no combat to a campaign that declares no system", () => {
    setupMocks({
      combatants: [combatant("e1", "Ines Calloway", "Wayfarer")],
      systemId: null,
    });
    renderWindow();

    expect(
      screen.getByText(/no installed game system provides combat/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /start combat/i }),
    ).not.toBeInTheDocument();
  });

  it("offers a combatant picker to a writer", () => {
    setupMocks({
      combatants: [
        combatant("e1", "Ines Calloway", "Wayfarer"),
        combatant("e2", "Bandit", "NPC"),
      ],
    });
    renderWindow();

    expect(screen.getByText(/no active combat/i)).toBeInTheDocument();
    expect(screen.getByText("Ines Calloway")).toBeInTheDocument();
    expect(screen.getByText("Bandit")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /start combat/i }),
    ).toBeDisabled();
  });

  it("hides the picker from a non-writer", () => {
    setupMocks({
      role: "PLAYER",
      combatants: [combatant("e1", "Ines Calloway", "Wayfarer")],
    });
    renderWindow();

    expect(
      screen.getByText(/waiting for the storyteller/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /start combat/i }),
    ).not.toBeInTheDocument();
  });

  it("reveals a count stepper and vitals-visibility select once a row is checked", async () => {
    const user = userEvent.setup();
    setupMocks({
      combatants: [combatant("e1", "Bandit", "NPC")],
    });
    renderWindow();

    expect(screen.queryByLabelText(/count/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole("checkbox", { name: /Bandit/ }));

    expect(screen.getByLabelText(/count/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/vitals/i)).toBeInTheDocument();
  });

  it("starts combat with one spawn line per selected combatant", async () => {
    const user = userEvent.setup();
    const { mutatePluginState } = setupMocks({
      combatants: [
        combatant("slow", "Slow One", "NPC", { wits: 40 }),
        combatant("fast", "Fast One", "NPC", { wits: 80 }),
      ],
    });
    renderWindow();

    await user.click(screen.getByRole("checkbox", { name: /Slow One/ }));
    await user.click(screen.getByRole("checkbox", { name: /Fast One/ }));
    await user.click(screen.getByRole("button", { name: /start combat/i }));

    await waitFor(() => expect(mutatePluginState).toHaveBeenCalled());
    const { method, args } = callArgs(mutatePluginState);
    expect(method).toBe("start");
    expect(args.spawns).toEqual([
      {
        entityId: "slow",
        entityType: "NPC",
        name: "Slow One",
        count: 1,
        vitalsVisibility: "VISIBLE",
      },
      {
        entityId: "fast",
        entityType: "NPC",
        name: "Fast One",
        count: 1,
        vitalsVisibility: "VISIBLE",
      },
    ]);
  });

  it("sends the Storyteller's own name for a spawn", async () => {
    const user = userEvent.setup();
    const { mutatePluginState } = setupMocks({
      combatants: [combatant("dagon", "Tidewyrm Spawn", "NPC")],
    });
    renderWindow();

    await user.click(screen.getByRole("checkbox", { name: /Tidewyrm Spawn/ }));
    await user.type(screen.getByLabelText("Name"), "Shape in the water");
    await user.click(screen.getByRole("button", { name: /start combat/i }));

    await waitFor(() => expect(mutatePluginState).toHaveBeenCalled());
    expect(callArgs(mutatePluginState).args.spawns[0]).toMatchObject({
      name: "Tidewyrm Spawn",
      label: "Shape in the water",
    });
  });

  it("seeds a horde spawn's initial vitals from the entity's own HP", async () => {
    const user = userEvent.setup();
    const { mutatePluginState } = setupMocks({
      combatants: [
        combatant("zombie", "Zombie", "NPC", {
          vigorCurrent: 8,
          vigorMax: 8,
        }),
      ],
    });
    renderWindow();

    await user.click(screen.getByRole("checkbox", { name: /Zombie/ }));
    const countInput = screen.getByLabelText(/count/i);
    await user.clear(countInput);
    await user.type(countInput, "3");
    await user.click(screen.getByRole("button", { name: /start combat/i }));

    await waitFor(() => expect(mutatePluginState).toHaveBeenCalled());
    const { args } = callArgs(mutatePluginState);
    expect(args.spawns[0]).toEqual({
      entityId: "zombie",
      entityType: "NPC",
      name: "Zombie",
      count: 3,
      vitalsVisibility: "VISIBLE",
      initialOverrides: { vigorCurrent: 8, vigorMax: 8 },
    });
  });

  it("computes turn order over the freshly spawned combatants, then reorders them", async () => {
    const user = userEvent.setup();
    const { mutatePluginState } = setupMocks({
      combatants: [
        combatant("slow", "Slow One", "NPC", { wits: 40 }),
        combatant("fast", "Fast One", "NPC", { wits: 80 }),
        combatant("mid", "Middling", "Wayfarer", { wits: 60 }),
      ],
      mutateResult: {
        error: undefined,
        data: {
          mutatePluginState: {
            state: encounterJson({
              participants: [
                participant("slow"),
                participant("fast"),
                participant("mid", { entityType: "Wayfarer" }),
              ],
            }),
          },
        },
      },
    });
    renderWindow();

    for (const name of ["Slow One", "Fast One", "Middling"]) {
      await user.click(
        screen.getByRole("checkbox", { name: new RegExp(name) }),
      );
    }
    await user.click(screen.getByRole("button", { name: /start combat/i }));

    await waitFor(() => expect(mutatePluginState).toHaveBeenCalledTimes(2));
    const first = callArgs(mutatePluginState, 0);
    expect(first.method).toBe("start");
    const second = callArgs(mutatePluginState, 1);
    expect(second.method).toBe("reorderParticipants");
    // Highest DEX first — the turn order the active RPG system computes.
    expect(second.args.combatantIds).toEqual(["fast", "mid", "slow"]);
    // A new fight opens on whoever the sort put first, not the first pick.
    expect(second.args.startFromTop).toBe(true);
  });

  it("addresses the state slot the registered combat system declares", async () => {
    const user = userEvent.setup();
    const { mutatePluginState } = setupMocks({
      combatants: [combatant("e1", "Ines Calloway", "Wayfarer")],
    });
    renderWindow();

    await user.click(screen.getByRole("checkbox", { name: /Ines/ }));
    await user.click(screen.getByRole("button", { name: /start combat/i }));

    // Neither the plugin id nor the key is written down in the window — both
    // come from whichever registered plugin declares combat.
    await waitFor(() => expect(mutatePluginState).toHaveBeenCalled());
    const call = mutatePluginState.mock.calls[0][0];
    expect(call.pluginId).toBe(COMBAT_PLUGIN?.pluginId);
    expect(call.key).toBe(COMBAT_PLUGIN?.combat.stateKey);
    expect(call.pluginId).toBeTruthy();
    expect(call.key).toBeTruthy();
  });
});

describe("CombatWindow — active encounter", () => {
  const roster = [
    combatant("e1", "Ines Calloway", "Wayfarer", {
      vigorCurrent: 9,
      vigorMax: 12,
    }),
    combatant("e2", "Bandit", "Bandit", {
      vigorCurrent: 4,
      vigorMax: 13,
    }),
  ];

  function activeMocks(overrides = {}) {
    return setupMocks({
      combatants: roster,
      queriedState: encounterJson({
        round: 3,
        currentIndex: 1,
        participants: [
          participant("e1", { entityType: "Wayfarer" }),
          participant("e2", { entityType: "Bandit" }),
        ],
      }),
      ...overrides,
    });
  }

  it("renders the round and the roster in participant order", () => {
    activeMocks();
    renderWindow();

    expect(screen.getByText(/round 3/i)).toBeInTheDocument();
    const rows = screen.getAllByRole("listitem");
    expect(within(rows[0]).getByText("Ines Calloway")).toBeInTheDocument();
    // "Bandit" is both the name and the type here, so it appears more than once
    // in the fallback row.
    expect(within(rows[1]).getAllByText("Bandit").length).toBeGreaterThan(0);
  });

  it("marks the participant at currentIndex as the current turn", () => {
    activeMocks();
    renderWindow();

    const rows = screen.getAllByRole("listitem");
    expect(
      within(rows[0]).queryByText(/current turn/i),
    ).not.toBeInTheDocument();
    expect(within(rows[1]).getByText(/current turn/i)).toBeInTheDocument();
  });

  it("mounts a registered combatant card and passes it the participant", () => {
    activeMocks();
    renderWindow();

    expect(screen.getByTestId("combatant-card")).toHaveTextContent("card:e1");
    expect(cardProps).toHaveBeenCalledWith(
      expect.objectContaining({
        combatantId: "e1",
        entityId: "e1",
        entityType: "Wayfarer",
        isCurrentTurn: false,
        combatMode: "AUTOMATED",
        participant: expect.objectContaining({ combatantId: "e1" }),
      }),
    );
  });

  it("falls back to a plain row for an entity type with no card", () => {
    activeMocks();
    renderWindow();

    const banditRow = screen.getAllByRole("listitem")[1];
    expect(within(banditRow).queryByTestId("combatant-card")).toBeNull();
    expect(within(banditRow).getAllByText("Bandit").length).toBeGreaterThan(0);
  });

  // The plugin-leak fix's combat-window counterpart: a registered card
  // must not mount for an entity type whose plugin isn't this campaign's own
  // declared system, even though COMBATANT_CARD_COMPONENTS has an entry for
  // it — same as a leftover Wayfarer surviving a campaign that switched
  // off (or never declared) that system.
  it("falls back to a plain row when the campaign declares a different system", () => {
    // Must still be a combat-capable system so the window's own
    // findCombatPlugin gate stays satisfied — only the combatant-card gate
    // (scoped to WAYFARER_PLUGIN_ID) is under test here.
    activeMocks({ systemId: OTHER_COMBAT_SYSTEM_ID });
    renderWindow();

    expect(screen.queryByTestId("combatant-card")).toBeNull();
    const harveyRow = screen.getAllByRole("listitem")[0];
    expect(
      within(harveyRow).getAllByText("Ines Calloway").length,
    ).toBeGreaterThan(0);
  });

  it("falls back to a plain row when the viewer can't read the sheet", () => {
    // A player's read: the server redacts extensionValues to {} and reports
    // canViewSheet false — mounting the plugin card would render an all-zero
    // stat block, so the roster shows the name-only row instead.
    activeMocks({
      combatants: [
        combatant("e1", "Ines Calloway", "Wayfarer", {}, false),
        combatant("e2", "Bandit", "Bandit", {}, false),
      ],
    });
    renderWindow();

    expect(screen.queryByTestId("combatant-card")).toBeNull();
    const harveyRow = screen.getAllByRole("listitem")[0];
    expect(
      within(harveyRow).getAllByText("Ines Calloway").length,
    ).toBeGreaterThan(0);
  });

  it("advances and ends the encounter", async () => {
    const user = userEvent.setup();
    const { mutatePluginState } = activeMocks();
    renderWindow();

    await user.click(screen.getByRole("button", { name: /next turn/i }));
    await waitFor(() => expect(mutatePluginState).toHaveBeenCalledTimes(1));
    expect(callArgs(mutatePluginState, 0).method).toBe("advanceTurn");

    await user.click(screen.getByRole("button", { name: /end combat/i }));
    await waitFor(() => expect(mutatePluginState).toHaveBeenCalledTimes(2));
    expect(callArgs(mutatePluginState, 1).method).toBe("end");
  });

  it("mirrors the encounter's round onto the campaign round clock", async () => {
    const user = userEvent.setup();
    const { advanceTimerRound } = activeMocks({
      roundTimer: { id: "timer-1" },
      // The mutation's own return value is what the round is read from, so
      // the clock never lags the encounter by a subscription round-trip.
      mutateResult: {
        error: undefined,
        data: {
          mutatePluginState: {
            state: encounterJson({
              round: 4,
              currentIndex: 0,
              participants: [participant("e1"), participant("e2")],
            }),
          },
        },
      },
    });
    renderWindow();

    await user.click(screen.getByRole("button", { name: /next turn/i }));

    await waitFor(() =>
      expect(advanceTimerRound).toHaveBeenCalledWith({
        id: "timer-1",
        round: 4,
        expectedStartedAt: null,
      }),
    );
  });

  // A lost compare-and-swap whose winner left the encounter exactly one step
  // on looks like our own win; only the clock's run tells them apart, so the
  // advance is conditional on the run this click saw.
  it("advances the round clock only from the run the Storyteller was looking at", async () => {
    const user = userEvent.setup();
    const runStartedAt = "2026-06-01T00:00:10.000Z";
    const { advanceTimerRound } = activeMocks({
      roundTimer: { id: "timer-1", startedAt: runStartedAt },
      mutateResult: {
        error: undefined,
        data: {
          mutatePluginState: {
            state: encounterJson({
              round: 4,
              currentIndex: 0,
              participants: [participant("e1"), participant("e2")],
            }),
          },
        },
      },
    });
    renderWindow();

    await user.click(screen.getByRole("button", { name: /next turn/i }));

    await waitFor(() =>
      expect(advanceTimerRound).toHaveBeenCalledWith({
        id: "timer-1",
        round: 4,
        expectedStartedAt: runStartedAt,
      }),
    );
  });

  it("resets the round clock when combat ends", async () => {
    const user = userEvent.setup();
    const { resetTimer } = activeMocks({ roundTimer: { id: "timer-1" } });
    renderWindow();

    await user.click(screen.getByRole("button", { name: /end combat/i }));

    await waitFor(() =>
      expect(resetTimer).toHaveBeenCalledWith({ id: "timer-1" }),
    );
  });

  it("leaves the round clock running when ending combat is refused", async () => {
    const user = userEvent.setup();
    const { resetTimer, mutatePluginState } = activeMocks({
      roundTimer: { id: "timer-1" },
      mutateResult: { error: { message: "Not allowed" } },
    });
    renderWindow();

    await user.click(screen.getByRole("button", { name: /end combat/i }));

    await waitFor(() => expect(mutatePluginState).toHaveBeenCalled());
    expect(resetTimer).not.toHaveBeenCalled();
  });

  it("advances once for a double-clicked Next Turn", async () => {
    const user = userEvent.setup();
    const { mutatePluginState } = activeMocks();
    let release: (value: unknown) => void = () => {};
    mutatePluginState.mockImplementationOnce(
      () => new Promise((resolve) => (release = resolve)),
    );
    renderWindow();

    const nextTurn = screen.getByRole("button", { name: /next turn/i });
    await user.dblClick(nextTurn);

    expect(mutatePluginState).toHaveBeenCalledTimes(1);
    expect(nextTurn).toBeDisabled();

    release({ error: undefined });
    await waitFor(() => expect(nextTurn).not.toBeDisabled());
    expect(mutatePluginState).toHaveBeenCalledTimes(1);
  });

  it("leaves timers alone for a table that has no round clock", async () => {
    const user = userEvent.setup();
    const { advanceTimerRound, startTimer, resetTimer } = activeMocks();
    renderWindow();

    await user.click(screen.getByRole("button", { name: /next turn/i }));
    await user.click(screen.getByRole("button", { name: /end combat/i }));

    // Combat must work exactly as it did before the feature existed.
    expect(advanceTimerRound).not.toHaveBeenCalled();
    expect(startTimer).not.toHaveBeenCalled();
    expect(resetTimer).not.toHaveBeenCalled();
  });

  it("reorders a participant by swapping it with its neighbour", async () => {
    const user = userEvent.setup();
    const { mutatePluginState } = activeMocks();
    renderWindow();

    await user.click(screen.getAllByRole("button", { name: /move later/i })[0]);

    await waitFor(() => expect(mutatePluginState).toHaveBeenCalled());
    const { method, args } = callArgs(mutatePluginState);
    expect(method).toBe("reorderParticipants");
    expect(args.combatantIds).toEqual(["e2", "e1"]);
  });

  it("removes a combatant from the encounter", async () => {
    const user = userEvent.setup();
    const { mutatePluginState } = activeMocks();
    renderWindow();

    await user.click(
      screen.getAllByRole("button", { name: /remove from combat/i })[0],
    );

    await waitFor(() => expect(mutatePluginState).toHaveBeenCalled());
    const { method, args } = callArgs(mutatePluginState);
    expect(method).toBe("removeParticipant");
    expect(args.combatantId).toBe("e1");
  });

  it("toggles a mid-fight Add Combatants panel and spawns reinforcements", async () => {
    const user = userEvent.setup();
    const { mutatePluginState } = activeMocks();
    renderWindow();

    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /add combatants/i }));
    expect(screen.getByRole("checkbox", { name: /Ines/ })).toBeInTheDocument();

    await user.click(screen.getByRole("checkbox", { name: /Ines/ }));
    await user.click(screen.getByRole("button", { name: /add to combat/i }));

    await waitFor(() => expect(mutatePluginState).toHaveBeenCalled());
    const { method, args } = callArgs(mutatePluginState);
    expect(method).toBe("addParticipants");
    expect(args.spawns).toEqual([
      {
        entityId: "e1",
        entityType: "Wayfarer",
        name: "Ines Calloway",
        count: 1,
        vitalsVisibility: "VISIBLE",
      },
    ]);
  });

  it("hides the writer-only controls from a player", () => {
    activeMocks({ role: "PLAYER" });
    renderWindow();

    expect(screen.getByText(/round 3/i)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /next turn/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /move later/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /remove from combat/i }),
    ).not.toBeInTheDocument();
  });

  it("surfaces a failed mutation as an error message", async () => {
    const user = userEvent.setup();
    activeMocks({ mutateResult: { error: { message: "Not allowed." } } });
    renderWindow();

    await user.click(screen.getByRole("button", { name: /next turn/i }));
    expect(await screen.findByText("Not allowed.")).toBeInTheDocument();
  });
});

describe("CombatWindow — instanced and masked combatants", () => {
  it("leaves out what the plugin says belongs to the instance alone", async () => {
    const user = userEvent.setup();
    const { updateEntity } = setupMocks({
      combatants: [
        combatant("zombie", "Zombie", "NPC", {
          vigorCurrent: 8,
          vigorMax: 8,
        }),
      ],
      queriedState: encounterJson({
        participants: [
          participant("zombie", {
            combatantId: "zombie-1",
            label: "Zombie 1",
            tracking: "INSTANCE",
            overrides: { vigorCurrent: 0, vigorMax: 9 },
          }),
        ],
      }),
    });
    renderWindow();

    await user.click(screen.getByRole("button", { name: /save to sheet/i }));

    // A fallen instance written back would spawn every later one fallen.
    await waitFor(() => expect(updateEntity).toHaveBeenCalled());
    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "zombie", extensionValuesPatch: { vigorMax: 9 } },
    });
  });

  it("commits an INSTANCE-tracked combatant's vitals to its sheet, then clears the override", async () => {
    const user = userEvent.setup();
    const { mutatePluginState, updateEntity } = setupMocks({
      combatants: [
        combatant("zombie", "Zombie", "NPC", {
          vigorCurrent: 8,
          vigorMax: 8,
        }),
      ],
      queriedState: encounterJson({
        participants: [
          participant("zombie", {
            combatantId: "zombie-1",
            label: "Zombie 1",
            tracking: "INSTANCE",
            overrides: { vigorCurrent: 3 },
          }),
        ],
      }),
    });
    renderWindow();

    await user.click(screen.getByRole("button", { name: /save to sheet/i }));

    await waitFor(() => expect(updateEntity).toHaveBeenCalled());
    expect(updateEntity).toHaveBeenCalledWith({
      // Only the instance's own values: the rest of the sheet is whatever the
      // entity holds when the write lands, not what the roster last read.
      input: { id: "zombie", extensionValuesPatch: { vigorCurrent: 3 } },
    });
    await waitFor(() => expect(mutatePluginState).toHaveBeenCalled());
    const { method, args } = callArgs(mutatePluginState);
    expect(method).toBe("clearOverrides");
    expect(args.combatantId).toBe("zombie-1");
    // Only what was written back is dropped from the instance.
    expect(args.keys).toEqual(["vigorCurrent"]);
  });

  // A horde shares one stat block: committing one instance would hand its
  // wounds to every other instance and every later spawn.
  it("offers no Save to sheet for an instance of a horde", () => {
    setupMocks({
      combatants: [combatant("zombie", "Zombie", "NPC", { vigorMax: 8 })],
      queriedState: encounterJson({
        participants: [
          participant("zombie", {
            combatantId: "zombie-1",
            label: "Zombie 1",
            tracking: "INSTANCE",
          }),
          participant("zombie", {
            combatantId: "zombie-2",
            label: "Zombie 2",
            tracking: "INSTANCE",
          }),
        ],
      }),
    });
    renderWindow();

    expect(
      screen.queryByRole("button", { name: /save to sheet/i }),
    ).not.toBeInTheDocument();
  });

  // The focus trap closes a window on any Escape nobody claimed, and the
  // Combat window has no unsaved-changes prompt to catch it.
  it("claims Escape in the rename field so it cancels the rename, not the window", async () => {
    const user = userEvent.setup();
    setupMocks({
      combatants: [combatant("zombie", "Zombie", "NPC", { vigorMax: 8 })],
      queriedState: encounterJson({
        participants: [
          participant("zombie", {
            combatantId: "zombie-1",
            label: "Zombie 1",
            tracking: "INSTANCE",
          }),
        ],
      }),
    });
    renderWindow();

    await user.click(screen.getByRole("button", { name: "Rename Zombie 1" }));
    const field = screen.getByRole("textbox", { name: "Rename Zombie 1" });
    const notPrevented = fireEvent.keyDown(field, { key: "Escape" });
    expect(notPrevented).toBe(false);
    expect(
      screen.queryByRole("textbox", { name: "Rename Zombie 1" }),
    ).not.toBeInTheDocument();
  });

  it("offers the roll-session choice in the header when several sessions are live", () => {
    setupMocks({
      combatants: [combatant("zombie", "Zombie", "NPC", { vigorMax: 8 })],
      queriedState: encounterJson({
        participants: [participant("zombie", { combatantId: "zombie-1" })],
      }),
      sessions: [
        { id: "s1", sessionNumber: 1, status: "IN_PROGRESS" },
        {
          id: "s2",
          sessionNumber: 2,
          status: "IN_PROGRESS",
          visibility: "PRIVATE",
        },
      ],
    });
    renderWindow();

    expect(screen.getByTestId("roll-session-picker")).toBeInTheDocument();
    expect(
      screen.getByText("Choose which session this fight's rolls go to."),
    ).toBeInTheDocument();
  });

  // Starting a fight can roll initiative; the choice used to appear only once
  // an encounter existed, so the first Start was refused.
  it("offers the roll-session choice before combat starts too", () => {
    setupMocks({
      combatants: [combatant("zombie", "Zombie", "NPC", { vigorMax: 8 })],
      sessions: [
        { id: "s1", sessionNumber: 1, status: "IN_PROGRESS" },
        { id: "s2", sessionNumber: 2, status: "IN_PROGRESS" },
      ],
    });
    renderWindow();

    expect(screen.getByText(/No active combat/)).toBeInTheDocument();
    expect(screen.getByTestId("roll-session-picker")).toBeInTheDocument();
  });

  it("renames a combatant and changes its vitals visibility from the roster", async () => {
    const user = userEvent.setup();
    const { mutatePluginState } = setupMocks({
      combatants: [combatant("zombie", "Zombie", "NPC", { vigorMax: 8 })],
      queriedState: encounterJson({
        participants: [
          participant("zombie", {
            combatantId: "zombie-1",
            label: "Zombie 1",
            tracking: "INSTANCE",
          }),
        ],
      }),
    });
    renderWindow();

    await user.click(screen.getByRole("button", { name: "Rename Zombie 1" }));
    const field = screen.getByRole("textbox", { name: "Rename Zombie 1" });
    await user.clear(field);
    await user.type(field, "Doorway zombie{Enter}");
    await waitFor(() => expect(mutatePluginState).toHaveBeenCalled());
    expect(callArgs(mutatePluginState)).toEqual({
      method: "setLabel",
      args: { combatantId: "zombie-1", label: "Doorway zombie" },
    });

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Vitals for Zombie 1" }),
      "MASKED",
    );
    await waitFor(() => expect(mutatePluginState).toHaveBeenCalledTimes(2));
    expect(callArgs(mutatePluginState, 1)).toEqual({
      method: "setVitalsVisibility",
      args: { combatantId: "zombie-1", vitalsVisibility: "MASKED" },
    });
  });

  it("sets how masked vitals show once a combatant is masked", async () => {
    const user = userEvent.setup();
    const { mutatePluginState } = setupMocks({
      combatants: [combatant("zombie", "Zombie", "NPC", { vigorMax: 8 })],
      queriedState: encounterJson({
        participants: [
          participant("zombie", {
            combatantId: "zombie-1",
            label: "Zombie 1",
            tracking: "INSTANCE",
            vitalsVisibility: "MASKED",
          }),
        ],
      }),
    });
    renderWindow();

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Masked vitals" }),
      "UNKNOWN",
    );

    await waitFor(() => expect(mutatePluginState).toHaveBeenCalled());
    expect(callArgs(mutatePluginState)).toEqual({
      method: "setMaskStyle",
      args: { maskStyle: "UNKNOWN" },
    });
  });

  it("falls back to a plain row with the masked band when the source entity can't be fetched", () => {
    // A MASKED-but-not-HIDDEN combatant naming a STORYTELLER-only entity —
    // this viewer's Combatants query never returns it, but the roster row
    // must still render from the participant's own label/entityType.
    setupMocks({
      combatants: [combatant("pc-1", "Vance", "Wayfarer")],
      queriedState: encounterJson({
        participants: [
          participant("pc-1", { entityType: "Wayfarer" }),
          participant("hidden-npc", {
            combatantId: "hidden-npc-1",
            entityType: "NPC",
            label: "Something in the dark",
            tracking: "INSTANCE",
            vitalsVisibility: "MASKED",
            vitalsBand: "critical",
          }),
        ],
      }),
    });
    renderWindow();

    // Appears twice — once in the roster row's own header, once in the
    // PlainCombatantRow fallback beneath it (no card can mount without the
    // entity) — so this asserts presence rather than uniqueness.
    expect(screen.getAllByText("Something in the dark").length).toBeGreaterThan(
      0,
    );
    expect(screen.getByText(/Vitals: critical/i)).toBeInTheDocument();
  });
});

describe("CombatWindow — live state", () => {
  it("prefers a live event over the query's cached value", () => {
    setupMocks({
      combatants: [combatant("e1", "Ines Calloway", "Wayfarer")],
      queriedState: encounterJson({
        round: 1,
        participants: [participant("e1")],
      }),
      liveState: {
        state: encounterJson({ round: 9, participants: [participant("e1")] }),
      },
    });
    renderWindow();

    expect(screen.getByText(/round 9/i)).toBeInTheDocument();
  });

  it("treats a null live event as combat having ended", () => {
    setupMocks({
      combatants: [combatant("e1", "Ines Calloway", "Wayfarer")],
      queriedState: encounterJson({
        round: 1,
        participants: [participant("e1")],
      }),
      liveState: { state: null },
    });
    renderWindow();

    // A plain `??` would fall back to the stale query value here.
    expect(screen.getByText(/no active combat/i)).toBeInTheDocument();
  });
});

describe("CombatWindow — refresh and live HP", () => {
  const roster = [
    combatant("e1", "Ines Calloway", "Wayfarer", {
      vigorCurrent: 9,
      vigorMax: 12,
    }),
    combatant("e2", "Bandit", "Bandit", {
      vigorCurrent: 4,
      vigorMax: 13,
    }),
  ];

  function activeMocks(overrides = {}) {
    return setupMocks({
      combatants: roster,
      queriedState: encounterJson({
        round: 3,
        currentIndex: 1,
        participants: [participant("e1"), participant("e2")],
      }),
      ...overrides,
    });
  }

  // The regression test for the window handing the chrome `() => {}`: the
  // title-bar button existed and did nothing, and on mobile it is the only
  // way to refetch at all.
  it("gives the window chrome a refresh that re-reads the roster and the encounter", () => {
    const { reexecuteCombatants, reexecutePluginState } = activeMocks();
    const { chrome } = renderWindow();

    const registered = chrome.setOnRefresh.mock.calls.at(-1)?.[0];
    // useWindowChromeSync stores it behind a setState updater.
    const onRefresh =
      typeof registered === "function" ? registered() : registered;
    expect(onRefresh).toBeTypeOf("function");

    reexecuteCombatants.mockClear();
    reexecutePluginState.mockClear();
    onRefresh();

    expect(reexecuteCombatants).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
    expect(reexecutePluginState).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  // The overlay blurs and blocks the window. Every hit re-reads the roster, so
  // showing it for a re-read hid the fight whenever something happened in it.
  it.each([
    ["the roster is re-read", { combatantsFetching: true }, false],
    ["the encounter is re-read", { stateFetching: true }, false],
    [
      "the roster loads for the first time",
      { combatantsFetching: true, combatantsLoaded: false },
      true,
    ],
    [
      "it is not known yet whether there is a fight",
      { stateFetching: true, queriedState: null },
      true,
    ],
  ])("when %s, sets the loading overlay correctly", (_when, mocks, shown) => {
    activeMocks(mocks);
    const { chrome } = renderWindow();

    expect(chrome.setLoading).toHaveBeenLastCalledWith(shown);
  });

  // HP lives on each entity's extensionValues, not in the combat blob, so the
  // roster follows the ENTITY ping. It used to follow combat events instead,
  // which meant a sheet edited anywhere but through a combat action reached
  // this roster only when somebody next advanced the turn.
  it("re-reads combatant HP when an entity changes", () => {
    const { reexecuteCombatants } = activeMocks();
    const { advance } = renderWindow(streamOf([]));

    reexecuteCombatants.mockClear();
    advance(entityChange(1));

    expect(reexecuteCombatants).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("ignores a change to something it does not render", () => {
    const { reexecuteCombatants } = activeMocks();
    const { advance } = renderWindow(streamOf([]));

    reexecuteCombatants.mockClear();
    advance({
      seq: 1,
      changes: [
        {
          seq: 1,
          resource: "NOTE",
          action: "UPDATED",
          id: "n1",
          actorUserId: null,
        },
      ],
    });

    expect(reexecuteCombatants).not.toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("does not re-read the roster before any change has arrived", () => {
    const { reexecuteCombatants } = activeMocks();
    renderWindow(streamOf([]));

    // Mount alone must not refetch — only a live change does.
    expect(reexecuteCombatants).not.toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });
});

describe("CombatWindow — turn order reordering", () => {
  const roster = [
    combatant("e1", "Ines Calloway", "Wayfarer"),
    combatant("e2", "Bandit", "Bandit"),
  ];

  function activeMocks(overrides = {}) {
    return setupMocks({
      combatants: roster,
      queriedState: encounterJson({
        round: 3,
        currentIndex: 1,
        participants: [participant("e1"), participant("e2")],
      }),
      ...overrides,
    });
  }

  // The drag handle is additive. useListReorder's own note names this window
  // as the reason arrow buttons exist: the handle's arrow keys need focus,
  // which a touch pointer cannot give it.
  it("offers a drag handle without taking away the arrow buttons", () => {
    activeMocks();
    renderWindow();

    expect(screen.getAllByRole("button", { name: /^Reorder / })).toHaveLength(
      2,
    );
    expect(
      screen.getAllByRole("button", { name: /move earlier/i }),
    ).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: /move later/i })).toHaveLength(
      2,
    );
  });

  it("hides the drag handle from a player", () => {
    activeMocks({ role: "PLAYER" });
    renderWindow();

    expect(
      screen.queryByRole("button", { name: /^Reorder / }),
    ).not.toBeInTheDocument();
  });
});

describe("CombatWindow — card bindings", () => {
  /** The props the last render handed the (stubbed) Wayfarer card. */
  function lastCard() {
    return cardProps.mock.calls.at(-1)![0] as Record<string, never> & {
      participants: { combatantId: string; rollsConcealed?: boolean }[];
      onRollDice: (input: Record<string, unknown>) => Promise<unknown>;
      onRollDiceFor: (
        combatantId: string,
        input: Record<string, unknown>,
      ) => Promise<unknown>;
      onSaveCombatant: (
        combatantId: string,
        values: Record<string, unknown>,
      ) => Promise<void>;
      onUpdateCombatant: (
        combatantId: string,
        update: (latest: Record<string, unknown>) => Record<string, unknown>,
      ) => Promise<void>;
      onCallCombatMethod: (
        method: string,
        args: Record<string, unknown>,
      ) => Promise<void>;
      onSetPendingReaction: (
        reaction: Record<string, unknown>,
        replacing?: Record<string, unknown> | null,
      ) => Promise<void>;
      onClearPendingReaction: (
        expected?: Record<string, unknown>,
      ) => Promise<void>;
    };
  }

  const ROLL = {
    groups: [{ count: 1, sides: 100 }],
    label: "Opposing POW",
  };

  function withEntityVisibility(
    entity: TestCombatant,
    visibility: string,
  ): TestCombatant {
    return { ...entity, visibility } as TestCombatant;
  }

  it("files a hidden combatant's rolls without naming its entity", async () => {
    const { rollDice } = setupMocks({
      combatants: [
        combatant("e1", "Ines Calloway", "Wayfarer", {
          vigorCurrent: 9,
        }),
      ],
      queriedState: encounterJson({
        participants: [
          participant("e1", {
            entityType: "Wayfarer",
            vitalsVisibility: "HIDDEN",
          }),
        ],
      }),
    });
    renderWindow();

    await lastCard().onRollDice(ROLL);

    expect(rollDice).toHaveBeenCalledTimes(1);
    expect(rollDice.mock.calls[0][0].input.entityId).toBeUndefined();
  });

  it("files a concealed combatant's initiative roll without naming its entity", async () => {
    const user = userEvent.setup();
    const { rollDice } = setupMocks({
      systemId: OTHER_COMBAT_SYSTEM_ID,
      combatants: [
        combatant("e1", "Ines Calloway", "Bandit", {}),
        combatant("e2", "Lurker", "Bandit", {}),
      ],
      mutateResult: {
        error: undefined,
        data: {
          mutatePluginState: {
            state: encounterJson({
              participants: [
                participant("e1", { entityType: "Bandit" }),
                participant("e2", {
                  entityType: "Bandit",
                  vitalsVisibility: "HIDDEN",
                }),
              ],
            }),
          },
        },
      },
    });
    renderWindow();

    await user.click(screen.getByRole("checkbox", { name: /Ines Calloway/ }));
    await user.click(screen.getByRole("checkbox", { name: /Lurker/ }));
    await user.click(screen.getByRole("button", { name: /start combat/i }));

    await waitFor(() => expect(rollDice).toHaveBeenCalledTimes(2));
    expect(rollDice.mock.calls[0][0].input.entityId).toBe("e1");
    expect(rollDice.mock.calls[1][0].input.entityId).toBeUndefined();
  });

  it("rolls a target's half under the target, and anonymously when it is masked over a hidden entity", async () => {
    const { rollDice } = setupMocks({
      combatants: [
        combatant("e1", "Ines Calloway", "Wayfarer", { pow: 50 }),
        combatant("e2", "Bandit", "Bandit", { pow: 60 }),
        withEntityVisibility(
          combatant("e3", "Tall Shade", "Bandit", { pow: 90 }),
          "STORYTELLER",
        ),
      ],
      queriedState: encounterJson({
        participants: [
          participant("e1", { entityType: "Wayfarer" }),
          participant("e2", { entityType: "Bandit" }),
          participant("e3", {
            entityType: "Bandit",
            vitalsVisibility: "MASKED",
          }),
        ],
      }),
    });
    renderWindow();

    const card = lastCard();
    expect(
      card.participants.find((p) => p.combatantId === "e3")?.rollsConcealed,
    ).toBe(true);

    await card.onRollDiceFor("e2", ROLL);
    await card.onRollDiceFor("e3", ROLL);

    expect(rollDice.mock.calls[0][0].input.entityId).toBe("e2");
    expect(rollDice.mock.calls[1][0].input.entityId).toBeUndefined();
  });

  it("hands each card every combatant's opaque plugin state, untouched", () => {
    setupMocks({
      combatants: [
        combatant("e1", "Ines Calloway", "Wayfarer", {}),
        combatant("e2", "Bandit", "Bandit", {}),
      ],
      queriedState: encounterJson({
        participants: [
          participant("e1", { entityType: "Wayfarer" }),
          participant("e2", {
            entityType: "Bandit",
            state: { anything: ["the", "plugin", "wrote"] },
          }),
        ],
      }),
    });
    renderWindow();

    const card = lastCard() as unknown as {
      participants: { combatantId: string; state?: unknown }[];
    };
    expect(
      card.participants.find((p) => p.combatantId === "e2")?.state,
    ).toEqual({ anything: ["the", "plugin", "wrote"] });
  });

  it("sends an instance's write with the values the card computed it from", async () => {
    const { mutatePluginState } = setupMocks({
      combatants: [combatant("zombie", "Zombie", "Wayfarer", { vigorMax: 8 })],
      queriedState: encounterJson({
        participants: [
          participant("zombie", {
            entityType: "Wayfarer",
            combatantId: "zombie-1",
            label: "Zombie 1",
            tracking: "INSTANCE",
            overrides: { vigorCurrent: 6 },
          }),
        ],
      }),
    });
    renderWindow();

    await lastCard().onSaveCombatant("zombie-1", { vigorCurrent: 2 });

    const { method, args } = callArgs(mutatePluginState);
    expect(method).toBe("setOverrides");
    expect(args.overrides).toEqual({ vigorCurrent: 2 });
    expect(args.expected).toMatchObject({ vigorCurrent: 6 });
  });

  it("writes only the sheet keys a card changed", async () => {
    const { updateEntity } = setupMocks({
      combatants: [
        combatant("e1", "Ines Calloway", "Wayfarer", {
          vigorCurrent: 9,
          luck: 50,
        }),
      ],
      queriedState: encounterJson({
        participants: [participant("e1", { entityType: "Wayfarer" })],
      }),
    });
    renderWindow();

    await lastCard().onSaveCombatant("e1", {
      vigorCurrent: 4,
      luck: 50,
    });

    expect(updateEntity).toHaveBeenCalledWith({
      input: { id: "e1", extensionValuesPatch: { vigorCurrent: 4 } },
    });
  });

  it("lands two hits on one sheet target that were made close together", async () => {
    const { updateEntity } = setupMocks({
      combatants: [
        combatant("e1", "Ines Calloway", "Wayfarer", {
          vigorCurrent: 10,
          luck: 50,
        }),
      ],
      queriedState: encounterJson({
        participants: [participant("e1", { entityType: "Wayfarer" })],
      }),
    });
    // The server merges each patch over what it stores and answers with the
    // sheet as stored — the roster query hasn't re-read it in between.
    let stored: Record<string, unknown> = { vigorCurrent: 10, luck: 50 };
    let release: () => void = () => undefined;
    const firstHeld = new Promise<void>((resolve) => {
      release = resolve;
    });
    updateEntity.mockImplementation(
      async (args: {
        input: { extensionValuesPatch: Record<string, unknown> };
      }) => {
        if (updateEntity.mock.calls.length === 1) await firstHeld;
        stored = { ...stored, ...args.input.extensionValuesPatch };
        return {
          error: undefined,
          data: {
            updateEntity: { extensionValues: stored, canViewSheet: true },
          },
        };
      },
    );
    renderWindow();

    const card = lastCard();
    const hit = (amount: number) => (latest: Record<string, unknown>) => ({
      ...latest,
      vigorCurrent: (latest.vigorCurrent as number) - amount,
    });
    const first = card.onUpdateCombatant("e1", hit(3));
    const second = card.onUpdateCombatant("e1", hit(4));
    release();
    await Promise.all([first, second]);

    // The second hit is worked out from the first one's result, not from the
    // 10 HP both cards rendered with.
    expect(updateEntity).toHaveBeenCalledTimes(2);
    expect(updateEntity.mock.calls[1][0]).toEqual({
      input: { id: "e1", extensionValuesPatch: { vigorCurrent: 3 } },
    });
    expect(stored.vigorCurrent).toBe(3);
  });

  it("runs a failed write's successor anyway, from the roster", async () => {
    const { updateEntity } = setupMocks({
      combatants: [
        combatant("e1", "Ines Calloway", "Wayfarer", {
          vigorCurrent: 10,
        }),
      ],
      queriedState: encounterJson({
        participants: [participant("e1", { entityType: "Wayfarer" })],
      }),
    });
    updateEntity
      .mockResolvedValueOnce({ error: { message: "Sheet locked." } })
      .mockResolvedValue({ error: undefined });
    renderWindow();

    const card = lastCard();
    const first = card.onUpdateCombatant("e1", (latest) => ({
      ...latest,
      vigorCurrent: 7,
    }));
    const second = card.onUpdateCombatant("e1", (latest) => ({
      ...latest,
      vigorCurrent: (latest.vigorCurrent as number) - 2,
    }));
    await expect(first).rejects.toThrow();
    await second;

    expect(updateEntity.mock.calls[1][0]).toEqual({
      input: { id: "e1", extensionValuesPatch: { vigorCurrent: 8 } },
    });
  });

  it("hands an instance's update the roster values and sends them as expected", async () => {
    const { mutatePluginState } = setupMocks({
      combatants: [combatant("zombie", "Zombie", "Wayfarer", { vigorMax: 8 })],
      queriedState: encounterJson({
        participants: [
          participant("zombie", {
            entityType: "Wayfarer",
            combatantId: "zombie-1",
            label: "Zombie 1",
            tracking: "INSTANCE",
            overrides: { vigorCurrent: 6 },
          }),
        ],
      }),
    });
    renderWindow();

    await lastCard().onUpdateCombatant("zombie-1", (latest) => ({
      ...latest,
      vigorCurrent: (latest.vigorCurrent as number) - 4,
    }));

    const { method, args } = callArgs(mutatePluginState);
    expect(method).toBe("setOverrides");
    expect(args.overrides).toMatchObject({ vigorCurrent: 2 });
    expect(args.expected).toMatchObject({ vigorCurrent: 6 });
  });

  it("rejects a card's write the server refused", async () => {
    const { updateEntity } = setupMocks({
      combatants: [
        combatant("e1", "Ines Calloway", "Wayfarer", {
          vigorCurrent: 9,
        }),
      ],
      queriedState: encounterJson({
        participants: [participant("e1", { entityType: "Wayfarer" })],
      }),
      mutateResult: { error: { message: "Not allowed." } },
    });
    updateEntity.mockResolvedValue({ error: { message: "Sheet locked." } });
    renderWindow();

    const card = lastCard();
    await expect(
      card.onSaveCombatant("e1", { vigorCurrent: 2 }),
    ).rejects.toThrow();
    await expect(
      card.onCallCombatMethod("applyAction", { combatantId: "e1" }),
    ).rejects.toThrow();
  });

  it("names the reaction it replaces and the one it resolves", async () => {
    const reaction = {
      initiatorCombatantId: "e1",
      targetCombatantId: "e2",
      payload: {},
    };
    const { mutatePluginState } = setupMocks({
      combatants: [
        combatant("e1", "Ines Calloway", "Wayfarer"),
        combatant("e2", "Bandit", "Bandit"),
      ],
      queriedState: encounterJson({
        participants: [
          participant("e1", { entityType: "Wayfarer" }),
          participant("e2", { entityType: "Bandit" }),
        ],
      }),
      mutateResult: {
        error: undefined,
        data: {
          mutatePluginState: {
            state: encounterJson({
              participants: [participant("e1"), participant("e2")],
              pendingReaction: reaction,
            }),
          },
        },
      },
    });
    renderWindow();

    const card = lastCard();
    await card.onSetPendingReaction(reaction, null);
    await card.onClearPendingReaction(reaction);

    expect(callArgs(mutatePluginState, 0).args.expected).toBeNull();
    expect(callArgs(mutatePluginState, 1)).toEqual({
      method: "clearPendingReaction",
      args: {
        expected: {
          initiatorCombatantId: "e1",
          targetCombatantId: "e2",
          payload: reaction.payload,
        },
      },
    });
  });

  it("rejects setting a reaction when a different one was already pending", async () => {
    setupMocks({
      combatants: [
        combatant("e1", "Ines Calloway", "Wayfarer"),
        combatant("e2", "Bandit", "Bandit"),
      ],
      queriedState: encounterJson({
        participants: [
          participant("e1", { entityType: "Wayfarer" }),
          participant("e2", { entityType: "Bandit" }),
        ],
      }),
      // The server declined: it kept the reaction someone else set first.
      mutateResult: {
        error: undefined,
        data: {
          mutatePluginState: {
            state: encounterJson({
              participants: [participant("e1"), participant("e2")],
              pendingReaction: {
                initiatorCombatantId: "e2",
                targetCombatantId: "e1",
                payload: {},
              },
            }),
          },
        },
      },
    });
    renderWindow();

    await expect(
      lastCard().onSetPendingReaction(
        { initiatorCombatantId: "e1", targetCombatantId: "e2", payload: {} },
        null,
      ),
    ).rejects.toThrow(/already waiting/i);
  });

  it("flags a combatant whose entity is gone and keeps it out of target pickers", () => {
    setupMocks({
      combatants: [combatant("e1", "Ines Calloway", "Wayfarer")],
      queriedState: encounterJson({
        participants: [
          participant("e1", { entityType: "Wayfarer" }),
          participant("deleted", { entityType: "Bandit", label: "Bandit 1" }),
        ],
      }),
    });
    renderWindow();

    expect(screen.getByText(/no longer in the campaign/i)).toBeInTheDocument();
    expect(lastCard().participants.map((p) => p.combatantId)).toEqual(["e1"]);
  });
});

describe("CombatWindow — turn safety", () => {
  const roster = [
    combatant("e1", "Ines Calloway", "Wayfarer", { wits: 10 }),
    combatant("e2", "Bandit", "Bandit", { wits: 20 }),
    combatant("r1", "Raider", "Bandit", { wits: 40 }),
    combatant("r2", "Mire Hound", "Bandit", { wits: 90 }),
  ];
  const fighting = [
    participant("e1", { entityType: "Wayfarer" }),
    participant("e2", { entityType: "Bandit" }),
  ];

  function activeMocks(overrides = {}) {
    return setupMocks({
      combatants: roster,
      queriedState: encounterJson({
        round: 3,
        currentIndex: 1,
        participants: fighting,
      }),
      ...overrides,
    });
  }

  function stateResult(json: string) {
    return {
      error: undefined,
      data: { mutatePluginState: { state: json } },
    };
  }

  it("sends the turn it is ending, and says so when that turn had already moved", async () => {
    const user = userEvent.setup();
    const { mutatePluginState, advanceTimerRound } = activeMocks({
      roundTimer: { id: "timer-1" },
      // Declined: the encounter as another Storyteller left it, two steps on.
      mutateResult: stateResult(
        encounterJson({ round: 4, currentIndex: 1, participants: fighting }),
      ),
    });
    renderWindow();

    await user.click(screen.getByRole("button", { name: /next turn/i }));

    await waitFor(() => expect(mutatePluginState).toHaveBeenCalled());
    expect(callArgs(mutatePluginState).args).toEqual({
      expectedRound: 3,
      expectedCombatantId: "e2",
    });
    expect(
      await screen.findByText(/turn had already moved on/i),
    ).toBeInTheDocument();
    expect(advanceTimerRound).not.toHaveBeenCalled();
  });

  it("moves the round clock on when removing the acting combatant hands the turn on", async () => {
    const user = userEvent.setup();
    const { advanceTimerRound } = activeMocks({
      roundTimer: { id: "timer-1" },
      mutateResult: stateResult(
        encounterJson({
          round: 4,
          currentIndex: 0,
          participants: [fighting[0]],
        }),
      ),
    });
    renderWindow();

    await user.click(
      screen.getAllByRole("button", { name: /remove from combat/i })[1],
    );

    await waitFor(() =>
      expect(advanceTimerRound).toHaveBeenCalledWith({
        id: "timer-1",
        round: 4,
        expectedStartedAt: null,
      }),
    );
  });

  it("makes the removal's clock advance conditional on the run it saw", async () => {
    const user = userEvent.setup();
    const runStartedAt = "2026-06-01T00:00:10.000Z";
    const { advanceTimerRound } = activeMocks({
      roundTimer: { id: "timer-1", startedAt: runStartedAt },
      mutateResult: stateResult(
        encounterJson({
          round: 4,
          currentIndex: 0,
          participants: [fighting[0]],
        }),
      ),
    });
    renderWindow();

    await user.click(
      screen.getAllByRole("button", { name: /remove from combat/i })[1],
    );

    await waitFor(() =>
      expect(advanceTimerRound).toHaveBeenCalledWith({
        id: "timer-1",
        round: 4,
        expectedStartedAt: runStartedAt,
      }),
    );
  });

  it("orders reinforcements among themselves, after everyone already fighting", async () => {
    const user = userEvent.setup();
    const arrived = [
      ...fighting,
      participant("r1", { entityType: "Bandit" }),
      participant("r2", { entityType: "Bandit" }),
    ];
    const { mutatePluginState } = activeMocks({
      mutateResult: stateResult(
        encounterJson({ round: 3, currentIndex: 1, participants: arrived }),
      ),
    });
    renderWindow();

    await user.click(screen.getByRole("button", { name: /add combatants/i }));
    await user.click(screen.getByRole("checkbox", { name: /Raider/ }));
    await user.click(screen.getByRole("checkbox", { name: /Mire Hound/ }));
    await user.click(screen.getByRole("button", { name: /add to combat/i }));

    await waitFor(() => expect(mutatePluginState).toHaveBeenCalledTimes(2));
    expect(callArgs(mutatePluginState, 1)).toEqual({
      method: "reorderParticipants",
      args: { combatantIds: ["e1", "e2", "r2", "r1"] },
    });
  });

  it("adds reinforcements once for a double-clicked Add to Combat", async () => {
    const user = userEvent.setup();
    const { mutatePluginState } = activeMocks();
    let release: (value: unknown) => void = () => {};
    mutatePluginState.mockImplementationOnce(
      () => new Promise((resolve) => (release = resolve)),
    );
    renderWindow();

    await user.click(screen.getByRole("button", { name: /add combatants/i }));
    await user.click(screen.getByRole("checkbox", { name: /Raider/ }));
    await user.dblClick(screen.getByRole("button", { name: /add to combat/i }));

    expect(mutatePluginState).toHaveBeenCalledTimes(1);
    release({ error: undefined });
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /add to combat/i }),
      ).not.toBeInTheDocument(),
    );
    expect(mutatePluginState).toHaveBeenCalledTimes(1);
  });
});

describe("CombatWindow — who may act for a combatant", () => {
  function owned(id: string, ownerUserId: string | null) {
    return {
      ...combatant(id, id, "Wayfarer"),
      ownerUserId,
    } as TestCombatant;
  }

  function mocksWith(
    role: string,
    combatants: TestCombatant[],
    extraMembers: Array<{ userId: string; role: string; displayName: string }>,
  ) {
    return setupMocks({
      role,
      combatants,
      extraMembers,
      queriedState: encounterJson({
        participants: combatants.map((c) =>
          participant(c.id, { entityType: "Wayfarer" }),
        ),
      }),
    });
  }

  function propsFor(combatantId: string) {
    const calls = cardProps.mock.calls.filter(
      ([props]) =>
        (props as { combatantId: string }).combatantId === combatantId,
    );
    return calls.at(-1)![0] as {
      viewerOwnsCombatant: boolean;
      ownerPlayerName: string | null;
    };
  }

  it("tells a player's card it is their own character, and no one else's", () => {
    mocksWith(
      "PLAYER",
      [owned("mine", CURRENT_USER_ID), owned("theirs", "user-2")],
      [{ userId: "user-2", role: "PLAYER", displayName: "Bob" }],
    );
    renderWindow();

    expect(propsFor("mine").viewerOwnsCombatant).toBe(true);
    expect(propsFor("theirs").viewerOwnsCombatant).toBe(false);
    // Only a writer is told who to wait on.
    expect(propsFor("mine").ownerPlayerName).toBeNull();
  });

  it("never tells an Observer they own a character", () => {
    mocksWith("OBSERVER", [owned("mine", CURRENT_USER_ID)], []);
    renderWindow();

    expect(propsFor("mine").viewerOwnsCombatant).toBe(false);
  });

  it("names the owning player on a writer's card, unless they can't act", () => {
    mocksWith(
      "STORYTELLER",
      [
        owned("bobs", "user-2"),
        owned("watchers", "user-3"),
        owned("npc", null),
      ],
      [
        { userId: "user-2", role: "PLAYER", displayName: "Bob" },
        { userId: "user-3", role: "OBSERVER", displayName: "Wendy" },
      ],
    );
    renderWindow();

    expect(propsFor("bobs").ownerPlayerName).toBe("Bob");
    expect(propsFor("watchers").ownerPlayerName).toBeNull();
    expect(propsFor("npc").ownerPlayerName).toBeNull();
    expect(propsFor("bobs").viewerOwnsCombatant).toBe(false);
  });
});

describe("CombatWindow — when something fails", () => {
  it("keeps the picked combatants when the start is refused", async () => {
    const user = userEvent.setup();
    const { mutatePluginState } = setupMocks({
      combatants: [combatant("dagon", "Tidewyrm Spawn", "NPC")],
    });
    mutatePluginState.mockResolvedValue({ error: new Error("refused") });
    renderWindow();

    await user.click(screen.getByRole("checkbox", { name: /Tidewyrm Spawn/ }));
    await user.type(screen.getByLabelText("Name"), "Shape in the water");
    await user.click(screen.getByRole("button", { name: /start combat/i }));

    await waitFor(() => expect(mutatePluginState).toHaveBeenCalled());
    expect(
      screen.getByRole("checkbox", { name: /Tidewyrm Spawn/ }),
    ).toBeChecked();
    expect(screen.getByLabelText("Name")).toHaveValue("Shape in the water");
  });

  // "No active combat" with a Start button would invite the Storyteller to
  // replace a fight that is still running.
  it("offers a retry, not a start, when the encounter can't be read", async () => {
    setupMocks({ combatants: [combatant("dagon", "Tidewyrm Spawn", "NPC")] });
    const reexecute = failQuery(PluginStateDocument);
    renderWindow();

    expect(screen.queryByText(/No active combat/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reexecute).toHaveBeenCalled();
  });

  // The combatants are in by then; an unhandled rejection left the round
  // clock stopped and said nothing.
  it("reports a failed initiative roll and still starts the round clock", async () => {
    const user = userEvent.setup();
    const { rollDice, startTimer } = setupMocks({
      systemId: OTHER_COMBAT_SYSTEM_ID,
      combatants: [combatant("e1", "Ines Calloway", "Bandit", {})],
      roundTimer: { id: "timer-1" },
      mutateResult: {
        error: undefined,
        data: {
          mutatePluginState: {
            state: encounterJson({
              participants: [participant("e1", { entityType: "Bandit" })],
            }),
          },
        },
      },
    });
    rollDice.mockResolvedValue({ data: undefined, error: undefined });
    renderWindow();

    await user.click(screen.getByRole("checkbox", { name: /Ines Calloway/ }));
    await user.click(screen.getByRole("button", { name: /start combat/i }));

    await waitFor(() =>
      expect(startTimer).toHaveBeenCalledWith({ id: "timer-1" }),
    );
    expect(
      screen.getByText(/Couldn't sort the turn order\. Couldn't roll dice\./),
    ).toBeInTheDocument();
  });
});

describe("CombatWindow's scene slot", () => {
  const fight = encounterJson({
    currentIndex: 1,
    participants: [
      participant("e-1", { label: "Ari" }),
      participant("e-2", { label: "Bo" }),
    ],
  });
  const combatants = [
    combatant("e-1", "Ari", "NPC"),
    combatant("e-2", "Bo", "NPC"),
  ];

  it("mounts the campaign system's scene with the roster and the turn", () => {
    setupMocks({
      systemId: OTHER_COMBAT_SYSTEM_ID,
      combatants,
      queriedState: fight,
    });
    renderWindow();

    expect(screen.getByTestId("combat-scene")).toBeInTheDocument();
    expect(sceneProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        encounterId: "enc-1",
        isWriter: true,
        currentCombatantId: "e-2",
        participants: [
          expect.objectContaining({ combatantId: "e-1", entityName: "Ari" }),
          expect.objectContaining({ combatantId: "e-2", entityName: "Bo" }),
        ],
      }),
    );
  });

  it("names nobody as acting when the acting combatant is hidden", () => {
    setupMocks({
      systemId: OTHER_COMBAT_SYSTEM_ID,
      role: "PLAYER",
      combatants,
      queriedState: fight.replace('"currentIndex":1', '"currentIndex":-1'),
    });
    renderWindow();

    expect(sceneProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ isWriter: false, currentCombatantId: null }),
    );
  });

  it("keeps the roster when the scene fails", () => {
    const silence = vi.spyOn(console, "error").mockImplementation(() => {});
    setupMocks({
      systemId: OTHER_COMBAT_SYSTEM_ID,
      combatants,
      queriedState: fight.replace("enc-1", "enc-broken"),
    });
    renderWindow();

    expect(screen.queryByTestId("combat-scene")).not.toBeInTheDocument();
    expect(screen.getAllByText("Ari")).not.toHaveLength(0);
    silence.mockRestore();
  });

  it("mounts none for a system that registers none", () => {
    setupMocks({ combatants, queriedState: fight });
    renderWindow();

    expect(screen.queryByTestId("combat-scene")).not.toBeInTheDocument();
    expect(screen.getAllByText("Bo")).not.toHaveLength(0);
  });
});
