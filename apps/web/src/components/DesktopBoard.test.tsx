import { useEffect, useState } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { useMutation, useQuery } from "urql";

import { DesktopBoard } from "./DesktopBoard";
import {
  CampaignDocument,
  CampaignInvitesDocument,
  EntitiesDocument,
  EventsDocument,
  MeDocument,
  SessionsDocument,
} from "../gql/graphql";
import type { CampaignRole } from "../gql/graphql";
import { useDesktopWindowsController } from "../hooks/useDesktopWindowsController";
import {
  DesktopWindowsContext,
  type DesktopWindowsApi,
} from "../lib/DesktopWindowsContext";
import { useWindowUnsavedChanges } from "../lib/WindowChromeContext";

function DraftForm({ label }: { label: string }) {
  const [draft, setDraft] = useState("");
  useWindowUnsavedChanges(draft !== "");
  return (
    <input
      aria-label={label}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
    />
  );
}

// DesktopBoard now reads window state from context (KAN-96 lifted ownership
// up to CampaignDesktopPage so a sibling sidebar can share it) rather than
// owning it itself — this harness stands in for that owner in isolation.
// Opening/closing a hidden catalog window is normally done by a sibling
// (the start menu), not DesktopBoard itself, so tests that need
// to open one drive the shared controller directly via onReady instead of
// clicking a UI element DesktopBoard doesn't render.
function Harness({
  campaignId,
  role,
  onReady,
}: {
  campaignId: string;
  role?: CampaignRole;
  onReady?: (windows: DesktopWindowsApi) => void;
}) {
  const desktopWindows = useDesktopWindowsController(campaignId);
  onReady?.(desktopWindows);
  return (
    <DesktopWindowsContext.Provider value={desktopWindows}>
      <DesktopBoard campaignId={campaignId} role={role} />
    </DesktopWindowsContext.Provider>
  );
}

// Chat's real content needs the campaign's chat feed; only its window chrome
// matters here (its id carries a taller minimum height than the default).
vi.mock("./ChatWindow", () => ({
  ChatWindow: () => <p>Chat content</p>,
}));

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

const CURRENT_USER_ID = "user-1";

vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
  if (args.query === MeDocument) {
    return [
      {
        data: { me: { id: CURRENT_USER_ID, email: "owner@example.com" } },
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
                userId: CURRENT_USER_ID,
                role: "OWNER",
                user: { id: CURRENT_USER_ID, displayName: "owner" },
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

  if (args.query === EventsDocument) {
    return [{ data: { events: [] }, fetching: false, stale: false }, vi.fn()];
  }

  if (args.query === SessionsDocument) {
    return [{ data: { sessions: [] }, fetching: false, stale: false }, vi.fn()];
  }

  if (args.query === CampaignInvitesDocument) {
    return [
      { data: { campaignInvites: [] }, fetching: false, stale: false },
      vi.fn(),
    ];
  }

  throw new Error("Unexpected query in test");
}) as never);

vi.mocked(useMutation).mockImplementation((() => [
  { fetching: false, stale: false },
  vi.fn(),
]) as never);

function mockRect(
  el: HTMLElement,
  rect: { left: number; top: number; width: number; height: number },
) {
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    ...rect,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    x: rect.left,
    y: rect.top,
    toJSON() {},
  } as DOMRect);
}

// "Sessions" now appears twice on the desk — once as a desktop icon's label,
// once as the open window's title — so window-title lookups scope themselves
// to the window subtree (Window marks it with data-window).
function windowTitle(name: string): HTMLElement {
  const match = screen
    .getAllByText(name, { selector: "span" })
    .find((el) => el.closest("[data-window]"));
  if (!match) {
    throw new Error(`No open window titled ${name}`);
  }
  return match;
}

function hasWindow(name: string): boolean {
  return screen
    .queryAllByText(name, { selector: "span" })
    .some((el) => el.closest("[data-window]"));
}

beforeEach(() => {
  localStorage.clear();
  // createDefaultLayout() scales window geometry to the actual viewport —
  // pinning it to the size DEFAULT_LAYOUT's numbers were hand-tuned against
  // keeps every hardcoded pixel assertion below (754px, 398px, etc.) exact,
  // the same way the rest of this file mocks getBoundingClientRect rather
  // than relying on jsdom's real layout engine.
  vi.stubGlobal("innerWidth", 1280);
  vi.stubGlobal("innerHeight", 800);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("DesktopBoard", () => {
  it("opens with every catalog window closed", () => {
    render(
      <MemoryRouter>
        <Harness campaignId="camp-1" role="OWNER" />
      </MemoryRouter>,
    );

    // KAN-269: no window opens itself — a first-time visitor gets a blank
    // desk, and only localStorage/synced state/a preset bring one back.
    expect(hasWindow("Members")).toBe(false);
    expect(hasWindow("Sessions")).toBe(false);
    expect(hasWindow("Timeline")).toBe(false);
    expect(hasWindow("Notes")).toBe(false);
  });

  it("opens a hidden window via toggle and closes it again", async () => {
    const user = userEvent.setup();
    let windows!: DesktopWindowsApi;
    render(<Harness campaignId="camp-1" onReady={(w) => (windows = w)} />);

    act(() => windows.toggle("timeline"));
    expect(screen.getByText("No events yet.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Close Timeline" }));
    expect(screen.queryByText("No events yet.")).not.toBeInTheDocument();
  });

  it("does not steal focus into a window that's already visible on first render", () => {
    // A window restored from localStorage (a returning visitor's saved
    // arrangement) rather than the empty-by-default catalog — it wasn't
    // "opened" by a user action just now, so focus should stay wherever
    // the page naturally starts (nothing, in this harness) rather than
    // landing inside it.
    localStorage.setItem(
      "campaignos:desktop:camp-1",
      JSON.stringify({
        timeline: {
          x: 28,
          y: 322,
          width: 480,
          height: 260,
          hidden: false,
          z: 1,
        },
      }),
    );

    render(
      <MemoryRouter>
        <Harness campaignId="camp-1" role="OWNER" />
      </MemoryRouter>,
    );

    expect(document.activeElement).toBe(document.body);
  });

  it("moves focus into a window that's opened via toggle after the first render", () => {
    let windows!: DesktopWindowsApi;
    render(<Harness campaignId="camp-1" onReady={(w) => (windows = w)} />);

    act(() => windows.toggle("timeline"));

    // Lands on the window's first real body content (the search field),
    // not chrome — see useFocusTrap's body-first preference.
    expect(screen.getByLabelText("Search events")).toHaveFocus();
  });

  it("persists the arrangement so a remount restores it", () => {
    let windows!: DesktopWindowsApi;
    const { unmount } = render(
      <Harness campaignId="camp-1" onReady={(w) => (windows = w)} />,
    );

    act(() => windows.toggle("timeline"));
    unmount();

    render(<Harness campaignId="camp-1" />);
    expect(screen.getByText("No events yet.")).toBeInTheDocument();
  });

  it("reset layout restores the defaults", () => {
    let windows!: DesktopWindowsApi;
    render(<Harness campaignId="camp-1" onReady={(w) => (windows = w)} />);

    act(() => windows.toggle("timeline"));
    act(() => windows.reset());

    expect(screen.queryByText("No events yet.")).not.toBeInTheDocument();
  });

  it("drags a window by its title bar and persists the new position", () => {
    // Sessions is closed by default now — seed it open at its shipped
    // geometry so this test can exercise dragging it.
    localStorage.setItem(
      "campaignos:desktop:camp-1",
      JSON.stringify({
        sessions: {
          x: 754,
          y: 24,
          width: 398,
          height: 340,
          hidden: false,
          z: 2,
        },
      }),
    );
    render(<Harness campaignId="camp-1" />);

    const board = screen.getByTestId("desktop-board");
    mockRect(board, { left: 0, top: 0, width: 1000, height: 800 });

    const sessionsTitle = windowTitle("Sessions");
    const windowEl = sessionsTitle.closest("div[style]") as HTMLElement;
    mockRect(windowEl, { left: 28, top: 24, width: 310, height: 280 });

    act(() => {
      sessionsTitle.dispatchEvent(
        new PointerEvent("pointerdown", {
          isPrimary: true,
          bubbles: true,
          clientX: 50,
          clientY: 50,
        }),
      );
    });

    // Unmoved: reflects the real rendered layout (sessions' default x),
    // not the synthetic getBoundingClientRect() mocked above.
    expect(windowEl.style.left).toBe("754px");

    act(() => {
      window.dispatchEvent(
        new PointerEvent("pointermove", { clientX: 150, clientY: 150 }),
      );
    });

    // Mid-drag the window rides on a transform — offset from where it was
    // when the gesture started (the mocked rect's 28/24), which the browser
    // can composite without laying the window out again on every frame.
    expect(windowEl.style.transform).toMatch(
      /^translate3d\(100px, 100px, 0(px)?\)$/,
    );

    act(() => {
      window.dispatchEvent(new PointerEvent("pointerup"));
    });

    // On commit the transform gives way to the real coordinates.
    expect(windowEl.style.transform).toBe("");
    expect(windowEl.style.left).toBe("128px");

    const stored = JSON.parse(
      localStorage.getItem("campaignos:desktop:camp-1")!,
    );
    expect(stored.sessions.x).toBe(128);
  });

  it("does not drag on a secondary-button press or a press on a title-bar button", () => {
    localStorage.setItem(
      "campaignos:desktop:camp-1",
      JSON.stringify({
        sessions: {
          x: 754,
          y: 24,
          width: 398,
          height: 340,
          hidden: false,
          z: 2,
        },
      }),
    );
    render(<Harness campaignId="camp-1" />);
    mockRect(screen.getByTestId("desktop-board"), {
      left: 0,
      top: 0,
      width: 1000,
      height: 800,
    });
    const sessionsTitle = windowTitle("Sessions");
    const windowEl = sessionsTitle.closest("div[style]") as HTMLElement;
    mockRect(windowEl, { left: 28, top: 24, width: 310, height: 280 });
    const titleBarButton = sessionsTitle.parentElement!.querySelector(
      "button",
    ) as HTMLElement;

    for (const [target, button] of [
      [sessionsTitle, 2],
      [titleBarButton, 0],
    ] as const) {
      act(() => {
        target.dispatchEvent(
          new PointerEvent("pointerdown", {
            isPrimary: true,
            bubbles: true,
            button,
            clientX: 50,
            clientY: 50,
          }),
        );
      });
      act(() => {
        window.dispatchEvent(
          new PointerEvent("pointermove", { clientX: 150, clientY: 150 }),
        );
      });
      act(() => {
        window.dispatchEvent(new PointerEvent("pointerup"));
      });

      expect(windowEl.style.transform).toBe("");
      expect(windowEl.style.left).toBe("754px");
    }
  });

  it("resizes a window by its handle and persists the new size", () => {
    // Sessions is closed by default now — seed it open at its shipped
    // geometry so this test can exercise resizing it.
    localStorage.setItem(
      "campaignos:desktop:camp-1",
      JSON.stringify({
        sessions: {
          x: 754,
          y: 24,
          width: 398,
          height: 340,
          hidden: false,
          z: 2,
        },
      }),
    );
    render(<Harness campaignId="camp-1" />);

    const board = screen.getByTestId("desktop-board");
    mockRect(board, { left: 0, top: 0, width: 1000, height: 800 });

    const sessionsTitle = windowTitle("Sessions");
    const windowEl = sessionsTitle.closest("div[style]") as HTMLElement;
    mockRect(windowEl, { left: 28, top: 24, width: 310, height: 280 });

    const handle = windowEl.querySelector(
      "[data-resize-handle]",
    ) as HTMLElement;

    act(() => {
      handle.dispatchEvent(
        new PointerEvent("pointerdown", {
          isPrimary: true,
          bubbles: true,
          clientX: 338,
          clientY: 304,
        }),
      );
    });

    // Unmoved: reflects the real rendered layout (sessions' default width),
    // not the synthetic getBoundingClientRect() mocked above.
    expect(windowEl.style.width).toBe("398px");

    act(() => {
      window.dispatchEvent(
        new PointerEvent("pointermove", { clientX: 438, clientY: 404 }),
      );
    });

    expect(windowEl.style.width).toBe("410px");
    expect(windowEl.style.height).toBe("380px");

    act(() => {
      window.dispatchEvent(new PointerEvent("pointerup"));
    });

    const stored = JSON.parse(
      localStorage.getItem("campaignos:desktop:camp-1")!,
    );
    expect(stored.sessions.width).toBe(410);
    expect(stored.sessions.height).toBe(380);
  });

  // Same guard as the title bar: a right-click's pointerup goes to the native
  // context menu, so a resize started by it stayed stuck to the cursor.
  it("does not resize on a secondary-button press", () => {
    localStorage.setItem(
      "campaignos:desktop:camp-1",
      JSON.stringify({
        sessions: {
          x: 754,
          y: 24,
          width: 398,
          height: 340,
          hidden: false,
          z: 2,
        },
      }),
    );
    render(<Harness campaignId="camp-1" />);
    mockRect(screen.getByTestId("desktop-board"), {
      left: 0,
      top: 0,
      width: 1000,
      height: 800,
    });
    const windowEl = windowTitle("Sessions").closest(
      "div[style]",
    ) as HTMLElement;
    mockRect(windowEl, { left: 28, top: 24, width: 310, height: 280 });
    const handle = windowEl.querySelector(
      "[data-resize-handle]",
    ) as HTMLElement;

    act(() => {
      handle.dispatchEvent(
        new PointerEvent("pointerdown", {
          isPrimary: true,
          bubbles: true,
          button: 2,
          clientX: 338,
          clientY: 304,
        }),
      );
    });
    act(() => {
      window.dispatchEvent(
        new PointerEvent("pointermove", { clientX: 438, clientY: 404 }),
      );
    });

    expect(windowEl.style.width).toBe("398px");
    expect(windowEl.style.height).toBe("340px");
  });

  // The ghost previews the geometry snapWindow will apply, which floors the
  // height at the dragged window's own minimum. Drawn with the global default
  // instead, a corner snap of chat on a short board previewed a window
  // shorter than the one that landed.
  it("draws the snap preview at the dragged window's own minimum height", () => {
    localStorage.setItem(
      "campaignos:desktop:camp-1",
      JSON.stringify({
        chat: {
          x: 300,
          y: 100,
          width: 360,
          height: 280,
          hidden: false,
          z: 2,
        },
      }),
    );
    render(<Harness campaignId="camp-1" />);

    const board = screen.getByTestId("desktop-board");
    Object.defineProperty(board, "clientWidth", {
      value: 1000,
      configurable: true,
    });
    Object.defineProperty(board, "clientHeight", {
      value: 400,
      configurable: true,
    });
    mockRect(board, { left: 0, top: 0, width: 1000, height: 400 });

    const chatTitle = windowTitle("Chat");
    const windowEl = chatTitle.closest("div[style]") as HTMLElement;
    mockRect(windowEl, { left: 300, top: 100, width: 360, height: 280 });

    act(() => {
      chatTitle.dispatchEvent(
        new PointerEvent("pointerdown", {
          isPrimary: true,
          bubbles: true,
          clientX: 320,
          clientY: 110,
        }),
      );
    });
    // The left edge, inside the top corner band: a quarter snap, whose half
    // of a 400px board (200) is under chat's 260px floor.
    act(() => {
      window.dispatchEvent(
        new PointerEvent("pointermove", { clientX: 2, clientY: 30 }),
      );
    });

    const ghost = document.querySelector<HTMLElement>('[class*="snapGhost"]');
    expect(ghost).not.toBeNull();
    expect(ghost!.style.height).toBe("260px");

    act(() => {
      window.dispatchEvent(
        new PointerEvent("pointerup", { clientX: 2, clientY: 30 }),
      );
    });
  });

  it("clamps resize to the minimum size and the board bounds", () => {
    // Sessions is closed by default now — seed it open at its shipped
    // geometry so this test can exercise resizing it.
    localStorage.setItem(
      "campaignos:desktop:camp-1",
      JSON.stringify({
        sessions: {
          x: 754,
          y: 24,
          width: 398,
          height: 340,
          hidden: false,
          z: 2,
        },
      }),
    );
    render(<Harness campaignId="camp-1" />);

    const board = screen.getByTestId("desktop-board");
    mockRect(board, { left: 0, top: 0, width: 1000, height: 800 });

    const sessionsTitle = windowTitle("Sessions");
    const windowEl = sessionsTitle.closest("div[style]") as HTMLElement;
    mockRect(windowEl, { left: 28, top: 24, width: 310, height: 280 });

    const handle = windowEl.querySelector(
      "[data-resize-handle]",
    ) as HTMLElement;

    act(() => {
      handle.dispatchEvent(
        new PointerEvent("pointerdown", {
          isPrimary: true,
          bubbles: true,
          clientX: 338,
          clientY: 304,
        }),
      );
    });

    act(() => {
      window.dispatchEvent(
        new PointerEvent("pointermove", { clientX: -900, clientY: -900 }),
      );
    });

    expect(windowEl.style.width).toBe("200px");
    expect(windowEl.style.height).toBe("150px");

    act(() => {
      window.dispatchEvent(
        new PointerEvent("pointermove", { clientX: 5000, clientY: 5000 }),
      );
    });

    expect(windowEl.style.width).toBe("972px");
    expect(windowEl.style.height).toBe("776px");

    act(() => {
      window.dispatchEvent(new PointerEvent("pointerup"));
    });
  });

  // Dragging used to push a layout update per pointermove, which re-rendered
  // every open window's content — the Leaflet map and relationship graph
  // included — at pointer-event rate. The gesture now drives the DOM directly
  // and commits once on pointerup.
  it("does not re-render other windows' content while a window is dragged", () => {
    let renders = 0;
    function CountingContent() {
      // Counted in a bodyless effect (runs after every commit) rather than
      // during render, which react-hooks/globals rightly rejects.
      useEffect(() => {
        renders += 1;
      });
      return <p>counted</p>;
    }

    let windows: DesktopWindowsApi | undefined;
    // onReady runs on every Harness render, so this counts layout-state
    // updates independently of whether memoisation absorbs them downstream.
    let stateUpdates = 0;
    render(
      <Harness
        campaignId="camp-1"
        onReady={(api) => {
          windows = api;
          stateUpdates += 1;
        }}
      />,
    );

    act(() =>
      windows!.openWindow({
        id: "entity:counted",
        title: "Counted",
        render: () => <CountingContent />,
        x: 10,
        y: 10,
        width: 200,
        height: 200,
      }),
    );
    expect(screen.getByText("counted")).toBeInTheDocument();

    // Sessions is closed by default now — open it before dragging it.
    act(() => windows!.toggle("sessions"));

    const board = screen.getByTestId("desktop-board");
    mockRect(board, { left: 0, top: 0, width: 1000, height: 800 });
    const sessionsTitle = windowTitle("Sessions");
    const windowEl = sessionsTitle.closest("div[style]") as HTMLElement;
    mockRect(windowEl, { left: 28, top: 24, width: 310, height: 280 });

    act(() => {
      sessionsTitle.dispatchEvent(
        new PointerEvent("pointerdown", {
          isPrimary: true,
          bubbles: true,
          clientX: 50,
          clientY: 50,
        }),
      );
    });

    const rendersAtDragStart = renders;
    const updatesAtDragStart = stateUpdates;
    for (let step = 0; step < 10; step += 1) {
      act(() => {
        window.dispatchEvent(
          new PointerEvent("pointermove", {
            clientX: 150 + step,
            clientY: 150 + step,
          }),
        );
      });
    }

    expect(windowEl.style.transform).toMatch(
      /^translate3d\(109px, 109px, 0(px)?\)$/,
    );
    // Ten pointermoves, zero layout-state updates: the gesture moved the DOM
    // node itself rather than round-tripping through React each frame.
    expect(stateUpdates).toBe(updatesAtDragStart);
    expect(renders).toBe(rendersAtDragStart);

    act(() => {
      window.dispatchEvent(new PointerEvent("pointerup"));
    });

    expect(windowEl.style.left).toBe("137px");
    // One commit at the end, and the memoised content element means the other
    // window's body is reused rather than rebuilt even for that.
    expect(stateUpdates).toBe(updatesAtDragStart + 1);
    expect(renders).toBe(rendersAtDragStart);
  });

  // Opening a window used to hand every *other* open window a freshly built
  // content element, because the board rebuilt them all from their render
  // functions whenever the set of dynamic windows changed — so opening one
  // entity window re-rendered every character sheet and note editor already
  // on the desk. Content is built once now, when the window is opened.
  it("does not re-render an open window's content when another window opens", () => {
    let renders = 0;
    function CountingContent() {
      useEffect(() => {
        renders += 1;
      });
      return <p>counted</p>;
    }

    let windows: DesktopWindowsApi | undefined;
    render(<Harness campaignId="camp-1" onReady={(api) => (windows = api)} />);

    act(() =>
      windows!.openWindow({
        id: "entity:counted",
        title: "Counted",
        render: () => <CountingContent />,
        x: 10,
        y: 10,
        width: 200,
        height: 200,
      }),
    );
    expect(screen.getByText("counted")).toBeInTheDocument();

    const rendersAfterOpen = renders;
    act(() =>
      windows!.openWindow({
        id: "entity:other",
        title: "Other",
        render: () => <p>other</p>,
        x: 20,
        y: 20,
        width: 200,
        height: 200,
      }),
    );

    expect(screen.getByText("other")).toBeInTheDocument();
    expect(renders).toBe(rendersAfterOpen);
  });

  it("keeps a minimized window with unsaved work mounted, and drops a clean one", async () => {
    const user = userEvent.setup();
    let windows!: DesktopWindowsApi;
    render(<Harness campaignId="camp-1" onReady={(w) => (windows = w)} />);

    for (const id of ["note-form:dirty", "note-form:clean"]) {
      act(() =>
        windows.openWindow({
          id,
          title: id,
          render: () => <DraftForm label={`Draft ${id}`} />,
          x: 10,
          y: 10,
          width: 200,
          height: 200,
        }),
      );
    }
    await user.type(
      screen.getByLabelText("Draft note-form:dirty"),
      "half a note",
    );

    act(() => windows.minimize("note-form:dirty"));
    act(() => windows.minimize("note-form:clean"));
    // The clean one leaves the board as before; the dirty one is only
    // hidden, so its draft survives.
    expect(
      screen.queryByLabelText("Draft note-form:clean"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByLabelText("Draft note-form:dirty").closest("[hidden]"),
    ).not.toBeNull();

    act(() => windows.restoreWindow("note-form:dirty"));
    expect(screen.getByLabelText("Draft note-form:dirty")).toHaveValue(
      "half a note",
    );
    expect(
      screen.getByLabelText("Draft note-form:dirty").closest("[hidden]"),
    ).toBeNull();
  });

  it("asks before a close from outside the chrome discards unsaved work", async () => {
    const user = userEvent.setup();
    let windows!: DesktopWindowsApi;
    render(<Harness campaignId="camp-1" onReady={(w) => (windows = w)} />);
    act(() =>
      windows.openWindow({
        id: "note-form:guarded",
        title: "Guarded",
        render: () => <DraftForm label="Draft guarded" />,
        x: 10,
        y: 10,
        width: 200,
        height: 200,
      }),
    );
    await user.type(screen.getByLabelText("Draft guarded"), "words");

    // What the close keyboard shortcut calls.
    act(() => windows.requestClose("note-form:guarded"));

    expect(
      screen.getByRole("heading", { name: "Unsaved changes" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Draft guarded")).toHaveValue("words");
  });

  it("doesn't let a window opened for the user (a push) steal focus from what they're typing in", () => {
    let windows!: DesktopWindowsApi;
    render(
      <>
        <input aria-label="Chat composer" />
        <Harness campaignId="camp-1" onReady={(w) => (windows = w)} />
      </>,
    );
    screen.getByLabelText("Chat composer").focus();

    act(() =>
      windows.openWindow({
        id: "entity:pushed",
        title: "Pushed",
        render: () => <button type="button">Inside pushed</button>,
        x: 10,
        y: 10,
        width: 200,
        height: 200,
        focus: "if-idle",
      }),
    );

    expect(hasWindow("Pushed")).toBe(true);
    expect(screen.getByLabelText("Chat composer")).toHaveFocus();
  });

  it("doesn't let windows restored by a server hydration steal focus", () => {
    let windows!: DesktopWindowsApi;
    render(
      <>
        <button type="button">Outside</button>
        <Harness campaignId="camp-1" onReady={(w) => (windows = w)} />
      </>,
    );
    screen.getByRole("button", { name: "Outside" }).focus();

    act(() =>
      windows.hydrateFromServer(
        {
          sessions: {
            x: 0,
            y: 0,
            width: 300,
            height: 200,
            hidden: false,
            z: 1,
          },
        },
        [],
        null,
      ),
    );

    expect(hasWindow("Sessions")).toBe(true);
    expect(screen.getByRole("button", { name: "Outside" })).toHaveFocus();
  });

  it("moves focus into a window raised by keyboard", async () => {
    let windows!: DesktopWindowsApi;
    render(<Harness campaignId="camp-1" onReady={(w) => (windows = w)} />);
    act(() => windows.toggle("sessions"));
    act(() => windows.toggle("timeline"));
    // Focus is in Timeline, the last one opened; Sessions sits behind it.

    await act(async () => {
      windows.bringToFront("sessions");
      windows.focusWindow("sessions");
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(
      windowTitle("Sessions")
        .closest("[data-window]")!
        .contains(document.activeElement),
    ).toBe(true);
  });
});
