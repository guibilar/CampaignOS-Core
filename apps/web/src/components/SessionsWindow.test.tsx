import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { CombinedError, useMutation, useQuery } from "urql";

import { SessionsWindow } from "./SessionsWindow";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import {
  CampaignDocument,
  DeleteSessionDocument,
  FinalizeSessionDocument,
  MeDocument,
  PauseSessionDocument,
  SessionsDocument,
  SetSessionVisibilityDocument,
  StartSessionDocument,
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

const playSessionStartSound = vi.fn();
const playSessionPauseSound = vi.fn();
const playSessionFinalizeSound = vi.fn();
vi.mock("../lib/sessionControlSound", () => ({
  playSessionStartSound: () => playSessionStartSound(),
  playSessionPauseSound: () => playSessionPauseSound(),
  playSessionFinalizeSound: () => playSessionFinalizeSound(),
}));

const CURRENT_USER_ID = "user-1";
const OTHER_USER_ID = "user-2";

const ownerMembers = [
  {
    userId: CURRENT_USER_ID,
    role: "OWNER",
    user: { id: CURRENT_USER_ID, displayName: "owner" },
  },
  {
    userId: OTHER_USER_ID,
    role: "PLAYER",
    user: { id: OTHER_USER_ID, displayName: "player" },
  },
];

const playerMembers = [
  {
    userId: CURRENT_USER_ID,
    role: "PLAYER",
    user: { id: CURRENT_USER_ID, displayName: "player" },
  },
];

const sessions = [
  {
    id: "sess-1",
    sessionNumber: 1,
    date: "2026-06-01T00:00:00.000Z",
    summary: "The party arrived in town.",
    status: "NEW",
    visibility: "PUBLIC",
    attendees: [
      {
        userId: CURRENT_USER_ID,
        user: { id: CURRENT_USER_ID, displayName: "owner" },
      },
    ],
  },
  {
    id: "sess-2",
    sessionNumber: 2,
    date: "2026-06-08T00:00:00.000Z",
    summary: null,
    status: "IN_PROGRESS",
    visibility: "PRIVATE",
    attendees: [],
  },
];

function setupMocks({
  members = ownerMembers,
  sessionList = sessions,
  deleteSession = vi.fn().mockResolvedValue({ data: { deleteSession: true } }),
  startSession = vi.fn().mockResolvedValue({ data: { startSession: {} } }),
  pauseSession = vi.fn().mockResolvedValue({ data: { pauseSession: {} } }),
  finalizeSession = vi
    .fn()
    .mockResolvedValue({ data: { finalizeSession: {} } }),
  setSessionVisibility = vi
    .fn()
    .mockResolvedValue({ data: { setSessionVisibility: {} } }),
  reexecuteSessions = vi.fn(),
  sessionsFetching = false,
} = {}) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MeDocument) {
      return [
        {
          data: { me: { id: CURRENT_USER_ID, email: "member" } },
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

    if (args.query === SessionsDocument) {
      return [
        {
          data: { sessions: sessionList },
          fetching: sessionsFetching,
          stale: false,
        },
        reexecuteSessions,
      ];
    }

    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === DeleteSessionDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        deleteSession,
      ];
    }
    if (document === StartSessionDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        startSession,
      ];
    }
    if (document === PauseSessionDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        pauseSession,
      ];
    }
    if (document === FinalizeSessionDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        finalizeSession,
      ];
    }
    if (document === SetSessionVisibilityDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        setSessionVisibility,
      ];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  return {
    deleteSession,
    startSession,
    pauseSession,
    finalizeSession,
    setSessionVisibility,
    reexecuteSessions,
  };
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
        <SessionsWindow />
      </MemoryRouter>
    </WindowChromeContext.Provider>,
  );
  return chromeApi;
}

describe("SessionsWindow", () => {
  it("keeps the list mounted through a refetch once it has data", () => {
    setupMocks({ sessionsFetching: true });
    setupDesktopWindows();
    renderWindow();

    expect(screen.getByText("The party arrived in town.")).toBeInTheDocument();
    expect(screen.queryByText(/Loading/)).not.toBeInTheDocument();
  });

  it("lists sessions in reverse-chronological order with attendees and recap", () => {
    setupMocks();
    setupDesktopWindows();
    renderWindow();

    const badges = screen.getAllByText(/^#\d$/);
    expect(badges[0]).toHaveTextContent("#2");
    expect(badges[1]).toHaveTextContent("#1");
    expect(screen.getByText("The party arrived in town.")).toBeInTheDocument();
    // Attendees render as email local parts to keep the row compact; the
    // full addresses stay in the title tooltip.
    expect(screen.getByText("owner")).toBeInTheDocument();
    expect(screen.getByTitle("owner")).toBeInTheDocument();
  });

  it("shows create/edit/delete controls for an Owner", () => {
    setupMocks();
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.getByRole("button", { name: "Log session" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Edit / })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: /^Delete / })).toHaveLength(2);
  });

  it("hides write controls for a Player (read-only)", () => {
    setupMocks({ members: playerMembers });
    setupDesktopWindows();
    renderWindow();

    expect(screen.getByText("The party arrived in town.")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Log session" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Edit / }),
    ).not.toBeInTheDocument();
  });

  it("shows an empty state when there are no sessions", () => {
    setupMocks({ sessionList: [] });
    setupDesktopWindows();
    renderWindow();

    expect(screen.getByText("No sessions logged yet.")).toBeInTheDocument();
  });

  it("opens a create window when + Log session is clicked", async () => {
    setupMocks();
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("button", { name: "Log session" }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "session-form:new", title: "Log Session" }),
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
        id: "session-form:sess-2",
        title: "Edit: Session #2",
      }),
    );
  });

  it("deletes a session after confirming and refetches", async () => {
    const { deleteSession, reexecuteSessions } = setupMocks();
    const { closeWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getAllByRole("button", { name: /^Delete / })[0]);
    await user.click(screen.getByRole("button", { name: /^Confirm delete/ }));

    expect(deleteSession).toHaveBeenCalledWith({ id: "sess-2" });
    // An edit form left open for the deleted session could only fail on Save.
    expect(closeWindow).toHaveBeenCalledWith("session-form:sess-2");
    expect(reexecuteSessions).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("reports its loading state and a network-only refresh to the window chrome", () => {
    const { reexecuteSessions } = setupMocks();
    setupDesktopWindows();
    const chromeApi = renderWindow();

    expect(chromeApi.setLoading).toHaveBeenCalledWith(false);
    const registered = chromeApi.setOnRefresh.mock.calls.at(-1)?.[0]() as
      (() => void) | undefined;
    registered?.();

    expect(reexecuteSessions).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("shows a status badge and visibility icon per session", () => {
    setupMocks();
    setupDesktopWindows();
    renderWindow();

    expect(screen.getByText("NEW")).toBeInTheDocument();
    expect(screen.getByText("LIVE")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Make session #1 private" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Make session #2 public" }),
    ).toBeInTheDocument();
  });

  it("shows read-only visibility icons for a Player", () => {
    setupMocks({ members: playerMembers });
    setupDesktopWindows();
    renderWindow();

    expect(screen.getByTitle("Public session")).toBeInTheDocument();
    expect(screen.getByTitle("Private session")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Make session/ }),
    ).not.toBeInTheDocument();
  });

  it("starts a NEW session, plays the start sound, and refetches", async () => {
    const { startSession, reexecuteSessions } = setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("button", { name: "Start session #1" }));

    expect(startSession).toHaveBeenCalledWith({ id: "sess-1" });
    expect(playSessionStartSound).toHaveBeenCalledTimes(1);
    expect(reexecuteSessions).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("pauses an IN_PROGRESS session and plays the pause sound", async () => {
    const { pauseSession } = setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("button", { name: "Pause session #2" }));

    expect(pauseSession).toHaveBeenCalledWith({ id: "sess-2" });
    expect(playSessionPauseSound).toHaveBeenCalledTimes(1);
  });

  it("finalizes a session only after confirming, and plays the finalize sound", async () => {
    const { finalizeSession } = setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Finalize session #2" }),
    );
    expect(finalizeSession).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /^Confirm finalize/ }));

    expect(finalizeSession).toHaveBeenCalledWith({ id: "sess-2" });
    expect(playSessionFinalizeSound).toHaveBeenCalledTimes(1);
  });

  it("cancels a pending finalize confirmation", async () => {
    const { finalizeSession } = setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Finalize session #2" }),
    );
    await user.click(screen.getByRole("button", { name: "Cancel finalize" }));

    expect(finalizeSession).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Finalize session #2" }),
    ).toBeInTheDocument();
  });

  it("toggles a session's visibility", async () => {
    const { setSessionVisibility } = setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Make session #1 private" }),
    );

    expect(setSessionVisibility).toHaveBeenCalledWith({
      id: "sess-1",
      visibility: "PRIVATE",
    });
  });

  it("asks before making a private session public", async () => {
    const { setSessionVisibility } = setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Make session #2 public" }),
    );
    // Publishing a private session's recap and rolls takes a second click.
    expect(setSessionVisibility).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", {
        name: /^Confirm making session #2 public/,
      }),
    );

    expect(setSessionVisibility).toHaveBeenCalledWith({
      id: "sess-2",
      visibility: "PUBLIC",
    });
  });

  it("keeps a session private when the confirmation is cancelled", async () => {
    const { setSessionVisibility } = setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Make session #2 public" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Keep the session private" }),
    );

    expect(setSessionVisibility).not.toHaveBeenCalled();
  });

  it("shows no transport controls for a FINALIZED session", () => {
    setupMocks({
      sessionList: [{ ...sessions[0], status: "FINALIZED" }, sessions[1]],
    });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.queryByRole("button", { name: "Start session #1" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Finalize session #1" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Make session #1 private" }),
    ).toBeInTheDocument();
  });

  it.each(["NEW", "PAUSED"])(
    "finalizes a %s session directly, without starting it first",
    async (status) => {
      const { finalizeSession } = setupMocks({
        sessionList: [{ ...sessions[0], status }, sessions[1]],
      });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(
        screen.getByRole("button", { name: "Finalize session #1" }),
      );
      await user.click(
        screen.getByRole("button", {
          name: "Confirm finalize of session #1",
        }),
      );

      expect(finalizeSession).toHaveBeenCalledWith({ id: "sess-1" });
    },
  );

  it("stays up, and offers a retry, when only a refresh failed", async () => {
    setupMocks();
    setupDesktopWindows();
    const reexecute = failRefresh(SessionsDocument);
    renderWindow();

    expect(screen.getByText("The party arrived in town.")).toBeInTheDocument();
    expect(
      screen.getByText(/couldn't refresh the sessions/i),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: "network-only" });
  });

  it("shows the newest of its actions' errors, not the first in line", () => {
    setupMocks();
    setupDesktopWindows();
    const answer = vi.mocked(useMutation).getMockImplementation()!;
    const failing = new Map<unknown, CombinedError>();
    const fail = (document: unknown, message: string) =>
      failing.set(
        document,
        new CombinedError({ graphQLErrors: [{ message }] as never }),
      );
    vi.mocked(useMutation).mockImplementation(((document: never) => {
      const [state, run] = answer(document) as unknown as [object, unknown];
      return [{ ...state, error: failing.get(document) }, run];
    }) as never);
    const tree = () => (
      <MemoryRouter>
        <SessionsWindow />
      </MemoryRouter>
    );

    fail(StartSessionDocument, "Couldn't start.");
    const view = render(tree());
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't start.");

    fail(PauseSessionDocument, "Couldn't pause.");
    view.rerender(tree());
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't pause.");
  });
});
