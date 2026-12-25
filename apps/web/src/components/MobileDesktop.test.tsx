import { useState, useSyncExternalStore } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery, useSubscription } from "urql";

import { leaveBackGuard } from "../lib/mobileBackGuard";
import { MobileDesktop } from "./MobileDesktop";
import type { MobileSheet } from "./MobileDesktop";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import {
  CampaignDiceRollsDocument,
  CampaignDocument,
  CharacterOptionsDocument,
  EntitiesDocument,
  EventsDocument,
  MeDocument,
  SessionsDocument,
} from "../gql/graphql";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";
import type { LayoutMap } from "../hooks/useDesktopLayout";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return {
    ...actual,
    useQuery: vi.fn(),
    useMutation: vi.fn(),
    useSubscription: vi.fn(),
  };
});

vi.mock("../lib/DesktopWindowsContext", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/DesktopWindowsContext")>();
  return { ...actual, useDesktopWindows: vi.fn() };
});

vi.mocked(useMutation).mockImplementation((() => [
  { fetching: false, stale: false },
  vi.fn(),
]) as never);

// MobileStatusBar's roll notification isn't under test here (see
// MobileStatusBar.test.tsx) — no roll has ever been delivered.
vi.mocked(useSubscription).mockImplementation((() => [
  { data: undefined, fetching: false, stale: false },
  vi.fn(),
]) as never);

// Built once, not inline in the mockImplementation below — MobileDiceDrawer
// (always mounted, even closed) compares this object's identity across
// renders to know when a genuinely new page arrived; a fresh object on
// every call reads as "new page" every render and loops forever (same
// pitfall MobileDiceDrawer.test.tsx documents).
const diceRollsResult = {
  data: { campaignDiceRolls: { rolls: [], hasMore: false } },
  fetching: false,
  stale: false,
};

vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
  if (args.query === MeDocument) {
    return [
      {
        data: { me: { id: "user-1", email: "me@example.com" } },
        fetching: false,
        stale: false,
      },
      vi.fn(),
    ];
  }
  if (args.query === CampaignDocument) {
    return [
      {
        data: {
          campaign: {
            id: "camp-1",
            name: "Campaign",
            members: [
              {
                userId: "user-1",
                role: "OWNER",
                user: { id: "user-1", displayName: "me" },
              },
            ],
          },
        },
        fetching: false,
        stale: false,
      },
      vi.fn(),
    ];
  }
  if (args.query === EntitiesDocument) {
    return [{ data: { entities: [] }, fetching: false, stale: false }, vi.fn()];
  }
  if (args.query === CharacterOptionsDocument) {
    return [{ data: { entities: [] }, fetching: false, stale: false }, vi.fn()];
  }
  if (args.query === EventsDocument) {
    return [{ data: { events: [] }, fetching: false, stale: false }, vi.fn()];
  }
  if (args.query === SessionsDocument) {
    return [{ data: { sessions: [] }, fetching: false, stale: false }, vi.fn()];
  }
  if (args.query === CampaignDiceRollsDocument) {
    return [diceRollsResult, vi.fn()];
  }
  throw new Error("Unexpected query in test");
}) as never);

// Stateful harness for the lifted sheet state: MobileDesktop no longer owns
// which sheet is open (CampaignDesktopPage does), so the tests' tap/Back
// flows need a real useState behind the sheet/onSheetChange pair.
function Harness({
  initialSheet = null,
  onSheetChange,
  ...props
}: {
  initialSheet?: MobileSheet;
  onSheetChange?: (next: MobileSheet) => void;
} & Partial<Parameters<typeof MobileDesktop>[0]>) {
  const [sheet, setSheet] = useState<MobileSheet>(initialSheet);
  return (
    <MobileDesktop
      campaignId="camp-1"
      campaignName="The Ashen Compact"
      sheet={sheet}
      onSheetChange={(next) => {
        setSheet(next);
        onSheetChange?.(next);
      }}
      {...props}
    />
  );
}

function renderMobileDesktop(
  windows = {},
  props: Parameters<typeof Harness>[0] = {},
) {
  vi.mocked(useDesktopWindows).mockReturnValue(
    createDesktopWindowsStub({ layout: LAYOUT, ...windows }),
  );
  render(
    <MemoryRouter>
      <Harness {...props} />
    </MemoryRouter>,
  );
}

const LAYOUT = {
  sessions: { x: 0, y: 0, width: 300, height: 200, hidden: false, z: 2 },
  timeline: { x: 0, y: 0, width: 300, height: 200, hidden: true, z: 1 },
};

// The app screen has its own back chevron and the nav bar has a Back
// button too — real, intentional overlap — so tests exercising the nav
// bar specifically scope their query to it.
function navBar() {
  return within(screen.getByRole("group", { name: "Navigation" }));
}

describe("MobileDesktop", () => {
  it("shows the foreground app when a window is open", () => {
    renderMobileDesktop();

    expect(
      screen.getByRole("heading", { name: "Sessions" }),
    ).toBeInTheDocument();
    expect(navBar().getByRole("button", { name: "Back" })).toBeEnabled();
  });

  it("shows the home screen when nothing is open", () => {
    renderMobileDesktop({
      layout: { sessions: { ...LAYOUT.sessions, hidden: true } },
    });

    expect(
      screen.getByRole("heading", { name: "The Ashen Compact" }),
    ).toBeInTheDocument();
    expect(navBar().getByRole("button", { name: "Back" })).toBeDisabled();
  });

  // A dynamic window that arrived through the workspace sync from another
  // device has a layout entry but no content here.
  it("looks past a frontmost window this shell cannot draw", () => {
    renderMobileDesktop({
      layout: {
        "entity:from-laptop": {
          x: 0,
          y: 0,
          width: 300,
          height: 200,
          hidden: false,
          z: 9,
        },
      },
    });

    expect(
      screen.getByRole("heading", { name: "The Ashen Compact" }),
    ).toBeInTheDocument();
  });

  it("shows the drawable app under an undrawable frontmost one", () => {
    renderMobileDesktop({
      layout: {
        ...LAYOUT,
        "entity:from-laptop": {
          x: 0,
          y: 0,
          width: 300,
          height: 200,
          hidden: false,
          z: 9,
        },
      },
    });

    expect(
      screen.getByRole("heading", { name: "Sessions" }),
    ).toBeInTheDocument();
  });

  it("minimizes the foreground app when Back is pressed from the nav bar", async () => {
    const user = userEvent.setup();
    const minimize = vi.fn();
    renderMobileDesktop({ minimize });

    await user.click(navBar().getByRole("button", { name: "Back" }));

    expect(minimize).toHaveBeenCalledWith("sessions");
  });

  it("opens Recents from the nav bar", async () => {
    const user = userEvent.setup();
    renderMobileDesktop();

    await user.click(navBar().getByRole("button", { name: "Recent apps" }));

    // Exact name, not a loose substring — Recents' own close button
    // ("Close Sessions") would otherwise also match.
    expect(
      screen.getByRole("button", { name: "Sessions" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Sessions" }),
    ).not.toBeInTheDocument();
  });

  it("returns from Recents to the app screen on Back, without minimizing", async () => {
    const user = userEvent.setup();
    const minimize = vi.fn();
    renderMobileDesktop({ minimize });

    await user.click(navBar().getByRole("button", { name: "Recent apps" }));
    await user.click(navBar().getByRole("button", { name: "Back" }));

    expect(
      screen.getByRole("heading", { name: "Sessions" }),
    ).toBeInTheDocument();
    expect(minimize).not.toHaveBeenCalled();
  });

  it("Home closes Recents and minimizes the foreground app", async () => {
    const user = userEvent.setup();
    const minimize = vi.fn();
    renderMobileDesktop({ minimize });

    await user.click(navBar().getByRole("button", { name: "Recent apps" }));
    await user.click(navBar().getByRole("button", { name: "Home" }));

    expect(minimize).toHaveBeenCalledWith("sessions");
  });

  // With more than one window on the board, minimizing only the topmost
  // left the next one still up — `screen` stayed "app" and Home needed a
  // second tap per window instead of going home in one.
  it("Home minimizes every window on the board, not just the foreground one", async () => {
    const user = userEvent.setup();
    const minimize = vi.fn();
    renderMobileDesktop({
      minimize,
      layout: {
        ...LAYOUT,
        timeline: { ...LAYOUT.timeline, hidden: false, z: 1 },
      },
    });

    await user.click(navBar().getByRole("button", { name: "Home" }));

    expect(minimize).toHaveBeenCalledWith("sessions");
    expect(minimize).toHaveBeenCalledWith("timeline");
  });

  describe("dice roll drawer", () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("opens on a tap on the status bar", async () => {
      const user = userEvent.setup();
      renderMobileDesktop();

      await user.click(screen.getByTestId("status-bar-handle"));

      expect(
        screen.getByRole("dialog", { name: "Dice Rolls" }),
      ).toHaveAttribute("data-open", "true");
    });

    it("closes again on a second tap", async () => {
      const user = userEvent.setup();
      renderMobileDesktop();

      const handle = screen.getByTestId("status-bar-handle");
      await user.click(handle);
      await user.click(handle);

      expect(
        screen.queryByRole("dialog", { name: "Dice Rolls" }),
      ).not.toBeInTheDocument();
    });

    it("opens from the keyboard", async () => {
      const user = userEvent.setup();
      renderMobileDesktop();

      // A real button beside the bar, not a role="button" wrapped around it
      // — that flattened the bar's own controls for assistive tech.
      const toggle = screen.getByRole("button", { name: "Dice Rolls" });
      expect(screen.getByTestId("status-bar-handle")).not.toHaveAttribute(
        "role",
      );
      expect(screen.getByTestId("status-bar-handle")).not.toContainElement(
        toggle,
      );
      toggle.focus();
      await user.keyboard("{Enter}");

      expect(
        screen.getByRole("dialog", { name: "Dice Rolls" }),
      ).toHaveAttribute("data-open", "true");
      expect(toggle).toHaveAttribute("aria-expanded", "true");
    });

    it("keeps a closed drawer's controls out of the tab order", () => {
      renderMobileDesktop();

      const drawer = document.getElementById("mobile-dice-drawer");
      expect(drawer).not.toBeNull();
      expect(drawer).toHaveAttribute("inert");
    });

    // The status bar owns controls of its own; tapping one of those is not
    // a tap on the bar.
    it("does not open when a control inside the status bar is tapped", async () => {
      const user = userEvent.setup();
      renderMobileDesktop({}, { onPersonalThemeOverrideChange: vi.fn() });

      const handle = screen.getByTestId("status-bar-handle");
      await user.click(
        within(handle).getByRole("button", { name: "Color preset" }),
      );

      expect(
        screen.queryByRole("dialog", { name: "Dice Rolls" }),
      ).not.toBeInTheDocument();
    });

    it("closes with Back before minimizing the foreground app", async () => {
      const user = userEvent.setup();
      const minimize = vi.fn();
      renderMobileDesktop({ minimize });

      await user.click(screen.getByTestId("status-bar-handle"));
      expect(
        screen.getByRole("dialog", { name: "Dice Rolls" }),
      ).toHaveAttribute("data-open", "true");

      await user.click(navBar().getByRole("button", { name: "Back" }));

      expect(
        screen.queryByRole("dialog", { name: "Dice Rolls" }),
      ).not.toBeInTheDocument();
      expect(minimize).not.toHaveBeenCalled();
    });

    it("opens on a downward drag of the status bar", async () => {
      // jsdom gives the drawer panel a zero-sized rect; the drag hook needs
      // its real height for the commit threshold.
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
        left: 0,
        top: 0,
        width: 390,
        height: 400,
        right: 390,
        bottom: 400,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      renderMobileDesktop();

      const handle = screen.getByTestId("status-bar-handle");
      const down = new MouseEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientY: 10,
      });
      Object.defineProperties(down, {
        pointerId: { value: 1 },
        pointerType: { value: "touch" },
        isPrimary: { value: true },
      });
      act(() => {
        handle.dispatchEvent(down);
        for (const y of [80, 170]) {
          const move = new MouseEvent("pointermove", {
            bubbles: true,
            clientY: y,
          });
          Object.defineProperties(move, {
            pointerId: { value: 1 },
            pointerType: { value: "touch" },
            isPrimary: { value: true },
          });
          window.dispatchEvent(move);
        }
        const up = new MouseEvent("pointerup", { bubbles: true, clientY: 170 });
        Object.defineProperties(up, {
          pointerId: { value: 1 },
          pointerType: { value: "touch" },
          isPrimary: { value: true },
        });
        window.dispatchEvent(up);
      });

      expect(
        screen.getByRole("dialog", { name: "Dice Rolls" }),
      ).toHaveAttribute("data-open", "true");
    });
  });

  // The media and timer sheets live in widgets outside the shell, but Back
  // still owns dismissing them — any open sheet wins over Recents and the
  // foreground app.
  it("Back closes an open media sheet instead of minimizing the app", async () => {
    const user = userEvent.setup();
    const minimize = vi.fn();
    const onSheetChange = vi.fn();
    renderMobileDesktop(
      { minimize },
      { initialSheet: "soundboard", onSheetChange },
    );

    await user.click(navBar().getByRole("button", { name: "Back" }));

    expect(onSheetChange).toHaveBeenCalledWith(null);
    expect(minimize).not.toHaveBeenCalled();
  });

  // The phone's own Back is a history pop. It used to pop the campaign route
  // itself, dropping the user on the dashboard with every draft gone.
  it("runs the shell's Back on a system Back instead of leaving the route", () => {
    const minimize = vi.fn();
    renderMobileDesktop({ minimize });

    // The shell pushed a guard entry for the open app.
    expect(
      (window.history.state as Record<string, unknown> | null)?.[
        "campaignosMobileBackGuard"
      ],
    ).toBe(true);

    act(() => {
      // What popping the guard leaves behind: the route's own entry.
      window.history.replaceState({}, "");
      window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
    });

    expect(minimize).toHaveBeenCalledWith("sessions");
  });

  describe("system Back with a draft kept behind Home", () => {
    const HOME_LAYOUT = {
      sessions: { ...LAYOUT.sessions, hidden: false, minimized: true },
      timeline: LAYOUT.timeline,
    };
    function onGuard() {
      return (
        (window.history.state as Record<string, unknown> | null)?.[
          "campaignosMobileBackGuard"
        ] === true
      );
    }
    beforeEach(async () => {
      // Let the previous test's unmount step off its guard (a real, async
      // history.back) before this one starts dispatching pops of its own. The
      // extra turn is when the guard forgets that pop, and stops ignoring one.
      await new Promise<void>((resolve) => leaveBackGuard(resolve));
      await new Promise((resolve) => setTimeout(resolve, 0));
      window.history.replaceState({}, "");
    });
    afterEach(() => {
      vi.restoreAllMocks();
      window.history.replaceState({}, "");
    });

    it("keeps a guard while a draft is unsaved even with nothing to go back from", () => {
      renderMobileDesktop({ layout: HOME_LAYOUT }, { hasUnsavedChanges: true });
      expect(onGuard()).toBe(true);
    });

    it("asks before leaving, and re-arms the guard when the reader stays", () => {
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      const back = vi
        .spyOn(window.history, "back")
        .mockImplementation(() => {});
      renderMobileDesktop({ layout: HOME_LAYOUT }, { hasUnsavedChanges: true });

      act(() => {
        window.history.replaceState({}, "");
        window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
      });

      expect(confirm).toHaveBeenCalledTimes(1);
      expect(back).not.toHaveBeenCalled();
      expect(onGuard()).toBe(true);

      // The next Back asks again rather than leaving silently.
      act(() => {
        window.history.replaceState({}, "");
        window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
      });
      expect(confirm).toHaveBeenCalledTimes(2);
    });

    it("pushes no guard on the home screen with nothing unsaved", () => {
      renderMobileDesktop({ layout: HOME_LAYOUT });
      expect(onGuard()).toBe(false);
    });

    it("steps off its own guard when the shell unmounts", async () => {
      const back = vi
        .spyOn(window.history, "back")
        .mockImplementation(() => {});
      vi.mocked(useDesktopWindows).mockReturnValue(
        createDesktopWindowsStub({ layout: LAYOUT }),
      );
      const { unmount } = render(
        <MemoryRouter>
          <Harness />
        </MemoryRouter>,
      );
      expect(onGuard()).toBe(true);
      unmount();
      await Promise.resolve();
      expect(back).toHaveBeenCalledTimes(1);
    });
  });

  // A Storyteller's force-open (or the palette) raises a window while the
  // player sits in Recents; it has to actually come to the front.
  it("leaves Recents when another window is raised over the current one", async () => {
    const user = userEvent.setup();
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({ layout: LAYOUT }),
    );
    const { rerender } = render(
      <MemoryRouter>
        <Harness />
      </MemoryRouter>,
    );

    await user.click(navBar().getByRole("button", { name: "Recent apps" }));
    expect(
      screen.queryByRole("heading", { name: "Sessions" }),
    ).not.toBeInTheDocument();

    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({
        layout: {
          ...LAYOUT,
          timeline: { ...LAYOUT.timeline, hidden: false, z: 3 },
        },
      }),
    );
    rerender(
      <MemoryRouter>
        <Harness />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("heading", { name: "Timeline" }),
    ).toBeInTheDocument();
  });

  // Back minimizing the front app surfaces the next one — not news, so
  // Recents (if open) would stay; here: the next app simply shows.
  it("does not treat the window under a minimized one as newly raised", async () => {
    const user = userEvent.setup();
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({
        layout: {
          ...LAYOUT,
          timeline: { ...LAYOUT.timeline, hidden: false, z: 1 },
        },
      }),
    );
    const { rerender } = render(
      <MemoryRouter>
        <Harness />
      </MemoryRouter>,
    );

    await user.click(navBar().getByRole("button", { name: "Recent apps" }));
    // Sessions closed from Recents: the timeline surfaces underneath.
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({
        layout: {
          sessions: { ...LAYOUT.sessions, hidden: true },
          timeline: { ...LAYOUT.timeline, hidden: false, z: 1 },
        },
      }),
    );
    rerender(
      <MemoryRouter>
        <Harness />
      </MemoryRouter>,
    );

    // Still in Recents (the Timeline card), not thrown into the app.
    expect(
      screen.getByRole("button", { name: "Timeline" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Timeline" }),
    ).not.toBeInTheDocument();
  });

  describe("with Dice Rolls switched off", () => {
    // The control for the assertions below: these are the queries that find
    // the drawer, its opener and the strip when the feature is on.
    it("renders them when the feature is on", () => {
      renderMobileDesktop({}, { initialSheet: "dice", role: "OWNER" });
      expect(document.getElementById("mobile-dice-drawer")).not.toBeNull();
      expect(
        screen.getByRole("button", { name: "Dice Rolls" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "d20" })).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Open Dice Rolls app" }),
      ).toBeInTheDocument();
    });

    it("renders no drawer, opener or quick-roll strip", async () => {
      const user = userEvent.setup();
      const onSheetChange = vi.fn();
      renderMobileDesktop(
        {},
        { disabledWindows: ["diceRolls"], role: "OWNER", onSheetChange },
      );

      expect(document.getElementById("mobile-dice-drawer")).toBeNull();
      expect(
        screen.queryByRole("button", { name: "Dice Rolls" }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText("d20")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Open Dice Rolls app" }),
      ).not.toBeInTheDocument();

      await user.click(screen.getByTestId("status-bar-handle"));
      expect(onSheetChange).not.toHaveBeenCalled();
    });

    it("drops a dice sheet left open when the feature goes away", () => {
      const onSheetChange = vi.fn();
      renderMobileDesktop(
        {},
        {
          initialSheet: "dice",
          disabledWindows: ["diceRolls"],
          onSheetChange,
        },
      );
      expect(onSheetChange).toHaveBeenCalledWith(null);
    });
  });

  describe("leaving for the dashboard with a draft kept behind Home", () => {
    const HOME_LAYOUT = {
      sessions: { ...LAYOUT.sessions, hidden: false, minimized: true },
    };
    beforeEach(async () => {
      // An earlier test mocked history.back under a shell's unmount pop, so
      // that pop never landed and lib/mobileBackGuard still waits on it —
      // which would queue this test's leave behind it forever. Land it.
      window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
      await new Promise((resolve) => setTimeout(resolve, 20));
      window.history.replaceState({}, "");
    });
    afterEach(() => {
      vi.restoreAllMocks();
      window.history.replaceState({}, "");
    });

    function renderRoutes() {
      vi.mocked(useDesktopWindows).mockReturnValue(
        createDesktopWindowsStub({ layout: HOME_LAYOUT }),
      );
      render(
        <MemoryRouter initialEntries={["/campaigns/camp-1"]}>
          <Routes>
            <Route
              path="/campaigns/:id"
              element={<Harness hasUnsavedChanges />}
            />
            <Route path="/dashboard" element={<p>Dashboard page</p>} />
          </Routes>
        </MemoryRouter>,
      );
    }

    it("asks first, and stays when the reader cancels", async () => {
      const user = userEvent.setup();
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      renderRoutes();

      await user.click(screen.getByRole("button", { name: "Dashboard" }));

      expect(confirm).toHaveBeenCalledWith(
        "Leave this campaign? Unsaved changes will be lost.",
      );
      expect(screen.queryByText("Dashboard page")).not.toBeInTheDocument();
      expect(
        (window.history.state as Record<string, unknown> | null)?.[
          "campaignosMobileBackGuard"
        ],
      ).toBe(true);
    });

    it("steps off the Back guard before navigating once confirmed", async () => {
      const user = userEvent.setup();
      vi.spyOn(window, "confirm").mockReturnValue(true);
      const back = vi.spyOn(window.history, "back");
      renderRoutes();

      await user.click(screen.getByRole("button", { name: "Dashboard" }));

      expect(back).toHaveBeenCalledTimes(1);
      expect(await screen.findByText("Dashboard page")).toBeInTheDocument();
    });
  });

  it("moves focus to the screen behind after an app bar's Back", async () => {
    const user = userEvent.setup();
    let layoutState: LayoutMap = {
      sessions: LAYOUT.sessions,
    };
    const listeners = new Set<() => void>();
    vi.mocked(useDesktopWindows).mockImplementation(() => {
      const layout = useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => layoutState,
      );
      return createDesktopWindowsStub({
        layout,
        minimize: (id) => {
          layoutState = {
            ...layoutState,
            [id]: { ...layoutState[id]!, minimized: true },
          };
          listeners.forEach((listener) => listener());
        },
      });
    });
    render(
      <MemoryRouter>
        <Harness />
      </MemoryRouter>,
    );

    const appBarBack = screen
      .getAllByRole("button", { name: "Back" })
      .find((button) => !navBar().queryAllByRole("button").includes(button))!;
    await user.click(appBarBack);

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "The Ashen Compact" }),
      ).toHaveFocus(),
    );
  });
});
