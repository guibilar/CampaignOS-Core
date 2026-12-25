import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { CountersWindow } from "./CountersWindow";
import {
  AdvanceCounterDocument,
  CampaignDocument,
  CountersDocument,
  DeleteCounterDocument,
  MeDocument,
  RegressCounterDocument,
  SetCounterProgressDocument,
} from "../gql/graphql";
import { failRefresh } from "../lib/failQueryStub";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useParams: () => ({ id: "camp-1" }) };
});

const openAddEditWindow = vi.fn();
const closeAddEditWindow = vi.fn();
vi.mock("../hooks/useAddEditWindow", () => ({
  useAddEditWindow: () => ({ openAddEditWindow, closeAddEditWindow }),
}));

const CURRENT_USER_ID = "user-1";

function makeCounter(overrides: Record<string, unknown> = {}) {
  return {
    id: "counter-1",
    name: "Doom of Harrow",
    description: "When it fills, the gate opens.",
    stepCount: 6,
    filled: 2,
    isComplete: false,
    currentStepDescription: "Strange dreams begin",
    steps: [
      { index: 1, description: null },
      { index: 2, description: "Strange dreams begin" },
      { index: 3, description: "Raiders mobilize" },
      { index: 4, description: null },
      { index: 5, description: "The gate cracks open" },
      { index: 6, description: "Harrow falls" },
    ],
    ...overrides,
  };
}

const mutations = {
  deleteCounter: vi.fn(),
  advanceCounter: vi.fn(),
  regressCounter: vi.fn(),
  setCounterProgress: vi.fn(),
};

function setupMocks({
  role = "OWNER",
  counters = [makeCounter()] as ReturnType<typeof makeCounter>[],
  fetching = false,
  loaded = true,
} = {}) {
  const meResult = {
    data: { me: { id: CURRENT_USER_ID, email: "st@example.com" } },
    fetching: false,
    stale: false,
  };
  const campaignResult = {
    data: {
      campaign: {
        id: "camp-1",
        name: "Campaign",
        members: [
          {
            userId: CURRENT_USER_ID,
            role,
            user: { id: CURRENT_USER_ID, displayName: "st" },
          },
        ],
      },
    },
    fetching: false,
    stale: false,
  };
  const countersResult = {
    data: loaded ? { counters } : undefined,
    fetching,
    stale: false,
  };
  const reexecuteCounters = vi.fn();

  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MeDocument) {
      return [meResult, vi.fn()];
    }
    if (args.query === CampaignDocument) {
      return [campaignResult, vi.fn()];
    }
    if (args.query === CountersDocument) {
      return [countersResult, reexecuteCounters];
    }
    throw new Error("Unexpected query in test");
  }) as never);

  const idle = { fetching: false, error: undefined, stale: false };
  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === DeleteCounterDocument) {
      return [idle, mutations.deleteCounter];
    }
    if (document === AdvanceCounterDocument) {
      return [idle, mutations.advanceCounter];
    }
    if (document === RegressCounterDocument) {
      return [idle, mutations.regressCounter];
    }
    if (document === SetCounterProgressDocument) {
      return [idle, mutations.setCounterProgress];
    }
    throw new Error("Unexpected mutation in test");
  }) as never);

  return { reexecuteCounters };
}

function renderWindow() {
  return render(
    <MemoryRouter>
      <CountersWindow />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mutations.deleteCounter.mockResolvedValue({
    data: { deleteCounter: true },
  });
  mutations.advanceCounter.mockResolvedValue({
    data: { advanceCounter: { id: "counter-1", filled: 3 } },
  });
  mutations.regressCounter.mockResolvedValue({
    data: { regressCounter: { id: "counter-1", filled: 1 } },
  });
  mutations.setCounterProgress.mockResolvedValue({
    data: { setCounterProgress: { id: "counter-1", filled: 5 } },
  });
});

describe("CountersWindow", () => {
  it("renders each counter with its progress and one segment per step", () => {
    setupMocks();

    renderWindow();

    expect(screen.getByText("Doom of Harrow")).toBeInTheDocument();
    expect(screen.getByText("2/6")).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Doom of Harrow progress" }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: /step \d of 6/ }),
    ).toHaveLength(6);
  });

  it("marks filled segments as pressed", () => {
    setupMocks();

    renderWindow();

    expect(screen.getByRole("button", { name: /step 2 of 6/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: /step 3 of 6/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("names each step's consequence in its accessible label", () => {
    setupMocks();

    renderWindow();

    expect(
      screen.getByRole("button", {
        name: "Doom of Harrow: step 5 of 6 — The gate cracks open",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Doom of Harrow: step 4 of 6" }),
    ).toBeInTheDocument();
  });

  it("shows the current and next consequences", () => {
    setupMocks();

    renderWindow();

    expect(screen.getByText("Strange dreams begin")).toBeInTheDocument();
    expect(screen.getByText("Raiders mobilize")).toBeInTheDocument();
  });

  it("shows an empty state when there are no counters", () => {
    setupMocks({ counters: [] });

    renderWindow();

    expect(screen.getByText("No counters yet.")).toBeInTheDocument();
  });

  it("blocks on the first load, before there is anything to show", () => {
    setupMocks({ fetching: true, loaded: false });

    renderWindow();

    expect(screen.getByText("Loading counters…")).toBeInTheDocument();
  });

  // A tick refetches network-only, and unmounting the list for that scrolled
  // the window back to the top — see CountersWindow's gate.
  it("keeps the rows mounted while a tick's refetch is in flight", () => {
    setupMocks({ fetching: true });

    renderWindow();

    expect(screen.queryByText("Loading counters…")).not.toBeInTheDocument();
    expect(screen.getByText("Doom of Harrow")).toBeInTheDocument();
  });

  it("advances a counter and refetches", async () => {
    const { reexecuteCounters } = setupMocks();
    renderWindow();

    await userEvent.click(
      screen.getByRole("button", { name: "Tick Doom of Harrow on one step" }),
    );

    expect(mutations.advanceCounter).toHaveBeenCalledWith({
      id: "counter-1",
    });
    await waitFor(() =>
      expect(reexecuteCounters).toHaveBeenCalledWith({
        requestPolicy: "network-only",
      }),
    );
  });

  it("regresses a counter", async () => {
    setupMocks();
    renderWindow();

    await userEvent.click(
      screen.getByRole("button", { name: "Tick Doom of Harrow back one step" }),
    );

    expect(mutations.regressCounter).toHaveBeenCalledWith({ id: "counter-1" });
  });

  it("disables the tick-back button on an empty counter", () => {
    setupMocks({
      counters: [makeCounter({ filled: 0, currentStepDescription: null })],
    });

    renderWindow();

    expect(
      screen.getByRole("button", { name: "Tick Doom of Harrow back one step" }),
    ).toBeDisabled();
  });

  it("disables the tick-on button on a complete counter", () => {
    setupMocks({
      counters: [makeCounter({ filled: 6, isComplete: true })],
    });

    renderWindow();

    expect(
      screen.getByRole("button", { name: "Tick Doom of Harrow on one step" }),
    ).toBeDisabled();
  });

  it("sets progress to the clicked segment", async () => {
    setupMocks();
    renderWindow();

    await userEvent.click(screen.getByRole("button", { name: /step 5 of 6/ }));

    expect(mutations.setCounterProgress).toHaveBeenCalledWith({
      id: "counter-1",
      filled: 5,
    });
  });

  it("un-ticks when the currently-last-filled segment is clicked", async () => {
    setupMocks();
    renderWindow();

    await userEvent.click(screen.getByRole("button", { name: /step 2 of 6/ }));

    expect(mutations.setCounterProgress).toHaveBeenCalledWith({
      id: "counter-1",
      filled: 1,
    });
  });

  it("requires a confirmation before deleting", async () => {
    setupMocks();
    renderWindow();

    await userEvent.click(
      screen.getByRole("button", { name: "Delete Doom of Harrow" }),
    );
    expect(mutations.deleteCounter).not.toHaveBeenCalled();

    await userEvent.click(
      screen.getByRole("button", { name: "Confirm delete of Doom of Harrow" }),
    );
    expect(mutations.deleteCounter).toHaveBeenCalledWith({ id: "counter-1" });
    // An edit form left open for the deleted counter could only fail on Save.
    await waitFor(() =>
      expect(closeAddEditWindow).toHaveBeenCalledWith("counter-1"),
    );
  });

  it("opens the create form", async () => {
    setupMocks();
    renderWindow();

    await userEvent.click(screen.getByRole("button", { name: /New counter/ }));

    expect(openAddEditWindow).toHaveBeenCalledWith(
      { mode: "create" },
      "New Counter",
      expect.any(Function),
    );
  });

  it("hides the write controls from a non-writer", () => {
    // A Player reaches this window now (KAN-278) — the API returns them the
    // revealed counters instead of refusing the read — so this is no longer a
    // belt-and-braces mirror of a server rejection. It is the only thing
    // between a player and the tick controls for a clock they can watch but
    // must not wind.
    setupMocks({ role: "PLAYER" });

    renderWindow();

    expect(
      screen.queryByRole("button", { name: /New counter/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Delete Doom of Harrow" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /step 5 of 6/ })).toBeDisabled();
  });
});

describe("CountersWindow — a revealed clock as a player sees it", () => {
  /**
   * The server redacts the prep to null before it reaches this component, so
   * what is asserted here is that the window renders the *face* of a clock
   * fine without any of it — no empty "Now"/"Next" rows, no blank paragraph
   * where the description was.
   */
  it("renders the segments and the name with every consequence redacted", () => {
    setupMocks({
      role: "PLAYER",
      // Every consequence already redacted to null, which is what the server
      // hands a Player — the component never sees the text at all.
      counters: [
        makeCounter({
          description: null,
          filled: 4,
          visibleToPlayers: true,
          currentStepDescription: null,
          steps: Array.from({ length: 6 }, (_unused, offset) => ({
            index: offset + 1,
            description: null,
          })),
        }),
      ],
    });

    renderWindow();

    expect(screen.getByText("Doom of Harrow")).toBeInTheDocument();
    expect(screen.getByText("4/6")).toBeInTheDocument();
    expect(screen.queryByText("Now")).not.toBeInTheDocument();
    expect(screen.queryByText("Next")).not.toBeInTheDocument();
  });

  // A campaign whose Storyteller has revealed nothing looks exactly like one
  // with no counters at all — which is the correct answer to "is the Storyteller
  // running a doom clock".
  it("shows an empty window when nothing is revealed", () => {
    setupMocks({ role: "PLAYER", counters: [] });

    renderWindow();

    expect(screen.getByText("No counters yet.")).toBeInTheDocument();
  });

  it("stays up, and offers a retry, when only a refresh failed", async () => {
    setupMocks();
    const reexecute = failRefresh(CountersDocument);
    renderWindow();

    expect(screen.getByText("Doom of Harrow")).toBeInTheDocument();
    expect(
      screen.getByText(/couldn't refresh the counters/i),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: "network-only" });
  });
});
