import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery, useSubscription } from "urql";

import { TimersWindow } from "./TimersWindow";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import {
  playTimerPauseSound,
  playTimerResetSound,
  playTimerStartSound,
  unlockTimerCompleteAudio,
} from "../lib/timerSound";
import {
  AdvanceCampaignTimerRoundDocument,
  CampaignDocument,
  CampaignTimersDocument,
  DeleteCampaignTimerDocument,
  MeDocument,
  OnCampaignTimerChangedDocument,
  PauseCampaignTimerDocument,
  ResetCampaignTimerDocument,
  StartCampaignTimerDocument,
} from "../gql/graphql";
import { failRefresh } from "../lib/failQueryStub";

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

// Opening the create/edit form needs the desktop's window manager, which
// isn't what these tests are about — same stub CountersWindow.test.tsx uses.
const openAddEditWindow = vi.fn();
const closeAddEditWindow = vi.fn();
vi.mock("../hooks/useAddEditWindow", () => ({
  useAddEditWindow: () => ({ openAddEditWindow, closeAddEditWindow }),
}));

// jsdom has no Audio — mock the module, not the DOM API, same as
// SessionsWindow.test.tsx does for sessionControlSound.
vi.mock("../lib/timerSound", () => ({
  playTimerStartSound: vi.fn(),
  playTimerPauseSound: vi.fn(),
  playTimerResetSound: vi.fn(),
  unlockTimerCompleteAudio: vi.fn(),
}));

// Every reading below is asserted against this instant, so the tests are exact
// arithmetic rather than something that drifts with how long they take.
const NOW = Date.parse("2026-06-01T12:00:00.000Z");
const CURRENT_USER_ID = "user-1";

interface TimerOverrides {
  id?: string;
  label?: string;
  mode?: "STOPWATCH" | "COUNTDOWN" | "ROUND";
  state?: "IDLE" | "RUNNING" | "PAUSED";
  durationSeconds?: number | null;
  elapsedSeconds?: number;
  startedAt?: string | null;
  roundNumber?: number;
  visibleToPlayers?: boolean;
  autoAdvanceTurn?: boolean;
}

function timer(overrides: TimerOverrides = {}) {
  return {
    id: "timer-1",
    campaignId: "camp-1",
    label: "Ritual",
    mode: "COUNTDOWN" as const,
    state: "IDLE" as const,
    durationSeconds: 60,
    elapsedSeconds: 0,
    startedAt: null,
    roundNumber: 1,
    visibleToPlayers: true,
    autoAdvanceTurn: false,
    serverNow: new Date(NOW).toISOString(),
    ...overrides,
  };
}

function setupMocks({
  role = "STORYTELLER",
  timers = [timer()] as ReturnType<typeof timer>[],
  combatTurnSeconds = 0,
  kind = "CAMPAIGN" as "CAMPAIGN" | "SCENARIO",
} = {}) {
  const startTimer = vi.fn().mockResolvedValue({ error: undefined });
  const pauseTimer = vi.fn().mockResolvedValue({ error: undefined });
  const resetTimer = vi.fn().mockResolvedValue({ error: undefined });
  const advanceRound = vi.fn().mockResolvedValue({ error: undefined });
  const deleteTimer = vi
    .fn()
    .mockResolvedValue({ data: { deleteCampaignTimer: true } });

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
        kind,
        combatTurnSeconds,
        members: [
          {
            userId: CURRENT_USER_ID,
            role,
            user: { id: CURRENT_USER_ID, email: "gm@example.com" },
          },
        ],
      },
    },
    fetching: false,
    stale: false,
  };
  const timersResult = {
    data: { campaignTimers: timers },
    fetching: false,
    stale: false,
  };

  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MeDocument) return [meResult, vi.fn()];
    if (args.query === CampaignDocument) return [campaignResult, vi.fn()];
    if (args.query === CampaignTimersDocument) return [timersResult, vi.fn()];
    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useSubscription).mockImplementation(((args: { query: unknown }) => {
    if (args.query === OnCampaignTimerChangedDocument) {
      return [{ data: undefined, fetching: false, stale: false }, vi.fn()];
    }
    throw new Error("Unexpected subscription in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    const idle = { fetching: false, error: undefined, stale: false };
    if (document === StartCampaignTimerDocument) return [idle, startTimer];
    if (document === PauseCampaignTimerDocument) return [idle, pauseTimer];
    if (document === ResetCampaignTimerDocument) return [idle, resetTimer];
    if (document === AdvanceCampaignTimerRoundDocument)
      return [idle, advanceRound];
    if (document === DeleteCampaignTimerDocument) return [idle, deleteTimer];
    throw new Error("Unexpected mutation in test");
  }) as never);

  return { startTimer, pauseTimer, resetTimer, advanceRound, deleteTimer };
}

function renderWindow() {
  render(
    <WindowChromeContext.Provider
      value={{
        setLoading: vi.fn(),
        setOnRefresh: vi.fn(),
        setTitleBarAction: vi.fn(),
        setHasUnsavedChanges: vi.fn(),
      }}
    >
      <MemoryRouter>
        <TimersWindow />
      </MemoryRouter>
    </WindowChromeContext.Provider>,
  );
}

describe("TimersWindow", () => {
  it("shows an idle countdown at its full duration", () => {
    setupMocks({ timers: [timer({ durationSeconds: 90 })] });
    renderWindow();

    expect(screen.getByText("1:30")).toBeInTheDocument();
    expect(screen.getByText(/not started/i)).toBeInTheDocument();
  });

  it("derives a running countdown's reading from startedAt, not elapsedSeconds", () => {
    vi.setSystemTime(NOW);
    setupMocks({
      timers: [
        timer({
          state: "RUNNING",
          durationSeconds: 60,
          elapsedSeconds: 0,
          // Started 20s ago in server time.
          startedAt: new Date(NOW - 20_000).toISOString(),
        }),
      ],
    });
    renderWindow();

    // The server sent elapsedSeconds: 0 — anything reading that field
    // directly would show a full minute here.
    expect(screen.getByText("0:40")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("shows a round clock's round number", () => {
    setupMocks({
      timers: [timer({ mode: "ROUND", durationSeconds: 30, roundNumber: 4 })],
    });
    renderWindow();

    expect(screen.getByText("Round 4")).toBeInTheDocument();
  });

  it("marks a timer hidden from players", () => {
    setupMocks({ timers: [timer({ visibleToPlayers: false })] });
    renderWindow();

    expect(screen.getByText("Hidden from players")).toBeInTheDocument();
  });

  it("starts a stopped timer and pauses a running one", async () => {
    const user = userEvent.setup();
    const { startTimer } = setupMocks();
    renderWindow();

    await user.click(screen.getByRole("button", { name: /^start ritual$/i }));

    expect(startTimer).toHaveBeenCalledWith({ id: "timer-1" });
  });

  it("pauses a running timer", async () => {
    const user = userEvent.setup();
    const { pauseTimer } = setupMocks({
      timers: [
        timer({ state: "RUNNING", startedAt: new Date(NOW).toISOString() }),
      ],
    });
    renderWindow();

    await user.click(screen.getByRole("button", { name: /^pause ritual$/i }));

    expect(pauseTimer).toHaveBeenCalledWith({ id: "timer-1" });
  });

  // Naming the round it moves to, not "one more", so two Storytellers (or a
  // double click) pressing together advance the table once, not twice.
  it("advances a round clock to the next round by number", async () => {
    const user = userEvent.setup();
    const { advanceRound } = setupMocks({
      timers: [timer({ mode: "ROUND", durationSeconds: 30, roundNumber: 3 })],
    });
    renderWindow();

    await user.click(screen.getByRole("button", { name: /next round/i }));

    expect(advanceRound).toHaveBeenCalledWith({ id: "timer-1", round: 4 });
  });

  it("offers no Next round control on a plain countdown", () => {
    setupMocks();
    renderWindow();

    expect(
      screen.queryByRole("button", { name: /next round/i }),
    ).not.toBeInTheDocument();
  });

  it("requires a confirmation step before deleting", async () => {
    const user = userEvent.setup();
    const { deleteTimer } = setupMocks();
    renderWindow();

    await user.click(screen.getByRole("button", { name: /^delete ritual$/i }));
    expect(deleteTimer).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: /confirm delete of ritual/i }),
    );
    await waitFor(() =>
      expect(deleteTimer).toHaveBeenCalledWith({ id: "timer-1" }),
    );
    await waitFor(() =>
      expect(closeAddEditWindow).toHaveBeenCalledWith("timer-1"),
    );
  });

  it.each(["PLAYER", "OBSERVER"] as const)(
    "shows %s the reading but none of the controls",
    (role) => {
      setupMocks({ role });
      renderWindow();

      // The point of the window for a player: they can read the clock.
      expect(screen.getByText("1:00")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /^start ritual$/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /new timer/i }),
      ).not.toBeInTheDocument();
    },
  );

  it("renders an empty state with no timers", () => {
    setupMocks({ timers: [] });
    renderWindow();

    expect(screen.getByText(/no timers yet/i)).toBeInTheDocument();
  });

  it("reports countdown progress on the bar", () => {
    vi.setSystemTime(NOW);
    setupMocks({
      timers: [
        timer({
          state: "RUNNING",
          durationSeconds: 100,
          startedAt: new Date(NOW - 25_000).toISOString(),
        }),
      ],
    });
    renderWindow();

    const bar = screen.getByRole("progressbar", { name: /ritual progress/i });
    expect(bar).toHaveAttribute("aria-valuenow", "25");
    vi.useRealTimers();
  });

  it("gives a stopwatch no progress bar, having nothing to be a fraction of", () => {
    setupMocks({
      timers: [timer({ mode: "STOPWATCH", durationSeconds: null })],
    });
    renderWindow();

    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("labels the reading for screen readers, where 1:30 reads as a clock time", () => {
    setupMocks({ timers: [timer({ durationSeconds: 90 })] });
    renderWindow();

    const row = screen.getByRole("listitem");
    expect(
      within(row).getByLabelText("Ritual: 1 minute 30 seconds, stopped"),
    ).toBeInTheDocument();
  });
});

describe("TimersWindow — sounds", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("plays the start tick and arms the completion chime on Start", async () => {
    const user = userEvent.setup();
    setupMocks();
    renderWindow();

    await user.click(screen.getByRole("button", { name: /^start ritual$/i }));

    expect(playTimerStartSound).toHaveBeenCalledTimes(1);
    // The chime later fires off the tick, outside any user gesture — this
    // click is what unlocks its element against autoplay policy.
    expect(unlockTimerCompleteAudio).toHaveBeenCalledTimes(1);
  });

  it("plays the pause tick on Pause", async () => {
    const user = userEvent.setup();
    setupMocks({
      timers: [
        timer({ state: "RUNNING", startedAt: new Date(NOW).toISOString() }),
      ],
    });
    renderWindow();

    await user.click(screen.getByRole("button", { name: /^pause ritual$/i }));

    expect(playTimerPauseSound).toHaveBeenCalledTimes(1);
    expect(playTimerStartSound).not.toHaveBeenCalled();
  });

  it("plays the reset tick on Reset", async () => {
    const user = userEvent.setup();
    setupMocks();
    renderWindow();

    await user.click(screen.getByRole("button", { name: /^reset ritual$/i }));

    expect(playTimerResetSound).toHaveBeenCalledTimes(1);
    expect(unlockTimerCompleteAudio).toHaveBeenCalledTimes(1);
  });

  it("arms the completion chime on Next round, the button a ROUND fight actually presses", async () => {
    const user = userEvent.setup();
    setupMocks({
      timers: [timer({ mode: "ROUND", durationSeconds: 30 })],
    });
    renderWindow();

    await user.click(screen.getByRole("button", { name: /next round/i }));

    expect(unlockTimerCompleteAudio).toHaveBeenCalledTimes(1);
  });
});

describe("TimersWindow — round clock default", () => {
  // TimerFormWindow has seeded a new round clock from the campaign's turn
  // length since it was written, and its own test covers that. Nothing ever
  // passed it the number, so the branch was dead and Manage Campaign's
  // "pre-fills this campaign's round clock" hint described nothing.
  it("offers no New timer in a scenario, where creating one is refused", () => {
    setupMocks({ kind: "SCENARIO" });
    renderWindow();

    expect(
      screen.queryByRole("button", { name: /new timer/i }),
    ).not.toBeInTheDocument();
  });

  it("hands the create form the campaign's combat turn length", async () => {
    const user = userEvent.setup();
    setupMocks({ timers: [], combatTurnSeconds: 45 });
    renderWindow();

    await user.click(screen.getByRole("button", { name: /new timer/i }));

    const render = openAddEditWindow.mock.calls.at(-1)?.[2];
    const element = render(vi.fn());
    expect(element.props.defaultTurnSeconds).toBe(45);
  });

  // The schema calls this "only a default: it pre-fills a new ROUND timer and
  // never retargets an existing one". Withholding the prop is what makes that
  // true by construction rather than by reasoning about the form's states.
  it("does not hand an existing timer the campaign default", async () => {
    const user = userEvent.setup();
    setupMocks({ combatTurnSeconds: 45 });
    renderWindow();

    await user.click(screen.getByRole("button", { name: /^Edit / }));

    const render = openAddEditWindow.mock.calls.at(-1)?.[2];
    const element = render(vi.fn());
    expect(element.props.defaultTurnSeconds).toBeUndefined();
  });

  // The edit form seeds its checkbox from the row it is handed, and the save
  // always sends the field — so a row without it turned auto-advance off on
  // any edit at all.
  it("hands the edit form the round clock's auto-advance setting", async () => {
    const user = userEvent.setup();
    setupMocks({
      timers: [timer({ mode: "ROUND", autoAdvanceTurn: true })],
    });
    renderWindow();

    await user.click(screen.getByRole("button", { name: /^Edit / }));

    const render = openAddEditWindow.mock.calls.at(-1)?.[2];
    const element = render(vi.fn());
    expect(element.props.mode.item.autoAdvanceTurn).toBe(true);
  });

  it("stays up, and offers a retry, when only a refresh failed", async () => {
    setupMocks();
    const reexecute = failRefresh(CampaignTimersDocument);
    renderWindow();

    expect(screen.getByText("Ritual")).toBeInTheDocument();
    expect(
      screen.getByText(/couldn't refresh the timers/i),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: "network-only" });
  });
});
