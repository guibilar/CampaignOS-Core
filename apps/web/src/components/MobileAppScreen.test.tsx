import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { useMutation, useQuery } from "urql";

import { MobileAppScreen } from "./MobileAppScreen";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import {
  CampaignDocument,
  EntitiesDocument,
  EventsDocument,
  MeDocument,
  SessionsDocument,
} from "../gql/graphql";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";
import { useWindowUnsavedChanges } from "../lib/WindowChromeContext";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn(), useMutation: vi.fn() };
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

// Stable per document, not a fresh vi.fn() per call. SessionsWindow feeds
// its refetch to useWindowChromeSync, which stores it in MobileAppScreen's
// state — a new identity every render would re-fire that effect on every
// render it causes, which is the infinite loop WindowChromeHost's own
// comment warns about rather than anything specific to the test.
const refetches = new Map<unknown, ReturnType<typeof vi.fn>>();
function refetchFor(query: unknown) {
  if (!refetches.has(query)) {
    refetches.set(query, vi.fn());
  }
  return refetches.get(query)!;
}

// Flipped by the loading test; everything else runs with the sessions query
// settled.
let sessionsFetching = false;

vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
  if (args.query === SessionsDocument) {
    return [
      {
        data: { sessions: [] },
        fetching: sessionsFetching,
        stale: false,
      },
      refetchFor(SessionsDocument),
    ];
  }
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
  if (args.query === EventsDocument) {
    return [{ data: { events: [] }, fetching: false, stale: false }, vi.fn()];
  }
  if (args.query === EntitiesDocument) {
    return [{ data: { entities: [] }, fetching: false, stale: false }, vi.fn()];
  }
  throw new Error("Unexpected query in test");
}) as never);

const LAYOUT = {
  sessions: { x: 0, y: 0, width: 300, height: 200, hidden: false, z: 2 },
  timeline: { x: 0, y: 0, width: 300, height: 200, hidden: true, z: 1 },
};

// A form whose draft is plain component state, reporting it as unsaved
// changes the way every real form window does.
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

function formStub(forms: Record<string, { z: number; minimized?: boolean }>) {
  const layout = Object.fromEntries(
    Object.entries(forms).map(([id, { z, minimized }]) => [
      id,
      { x: 0, y: 0, width: 300, height: 200, hidden: false, z, minimized },
    ]),
  );
  const dynamicWindows = Object.fromEntries(
    Object.keys(forms).map((id) => [
      id,
      { title: `Form ${id}`, content: <DraftForm label={`Draft ${id}`} /> },
    ]),
  );
  return createDesktopWindowsStub({ layout, dynamicWindows });
}

describe("MobileAppScreen", () => {
  it("keeps an app with unsaved work alive while it is minimized", async () => {
    const user = userEvent.setup();
    vi.mocked(useDesktopWindows).mockReturnValue(
      formStub({ "note-form:a": { z: 2 } }),
    );
    const { rerender } = render(<MobileAppScreen />);
    await user.type(screen.getByLabelText("Draft note-form:a"), "half a note");

    // Back minimizes it.
    vi.mocked(useDesktopWindows).mockReturnValue(
      formStub({ "note-form:a": { z: 2, minimized: true } }),
    );
    rerender(<MobileAppScreen />);
    expect(
      screen.queryByRole("heading", { name: "Form note-form:a" }),
    ).not.toBeInTheDocument();

    // Resumed from the grid or Recents: the draft is still there.
    vi.mocked(useDesktopWindows).mockReturnValue(
      formStub({ "note-form:a": { z: 3 } }),
    );
    rerender(<MobileAppScreen />);
    expect(screen.getByLabelText("Draft note-form:a")).toHaveValue(
      "half a note",
    );
  });

  it("gives each app its own instance when the foreground app changes", async () => {
    const user = userEvent.setup();
    vi.mocked(useDesktopWindows).mockReturnValue(
      formStub({ "entity:a": { z: 2 }, "entity:b": { z: 1 } }),
    );
    const { rerender } = render(<MobileAppScreen />);
    await user.type(screen.getByLabelText("Draft entity:a"), "for A");

    // B is pushed to the front (a Storyteller force-open, say).
    vi.mocked(useDesktopWindows).mockReturnValue(
      formStub({ "entity:a": { z: 2 }, "entity:b": { z: 5 } }),
    );
    rerender(<MobileAppScreen />);

    expect(screen.getByLabelText("Draft entity:b")).toHaveValue("");
  });

  it("shows the top window of the shared layout", () => {
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({ layout: LAYOUT }),
    );
    render(<MobileAppScreen />);

    expect(
      screen.getByRole("heading", { name: "Sessions" }),
    ).toBeInTheDocument();
  });

  it("follows the top of the z-stack when another window is raised", () => {
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({
        layout: {
          ...LAYOUT,
          timeline: { ...LAYOUT.timeline, hidden: false, z: 9 },
        },
      }),
    );
    render(<MobileAppScreen />);

    expect(
      screen.getByRole("heading", { name: "Timeline" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Sessions" }),
    ).not.toBeInTheDocument();
  });

  it("minimizes rather than closes the window when Back is pressed", async () => {
    const user = userEvent.setup();
    const minimize = vi.fn();
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({ layout: LAYOUT, minimize }),
    );
    render(<MobileAppScreen />);

    await user.click(screen.getByRole("button", { name: "Back" }));

    expect(minimize).toHaveBeenCalledWith("sessions");
  });

  // The shell moves focus off the hidden Back button once it hears of it.
  it("reports an app bar's Back after minimizing", async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({
        layout: LAYOUT,
        minimize: (id) => calls.push(`minimize:${id}`),
      }),
    );
    render(<MobileAppScreen onAppBack={(id) => calls.push(`back:${id}`)} />);

    await user.click(screen.getByRole("button", { name: "Back" }));

    expect(calls).toEqual(["minimize:sessions", "back:sessions"]);
  });

  it("renders nothing when no window is open", () => {
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({
        layout: { sessions: { ...LAYOUT.sessions, hidden: true } },
      }),
    );
    const { container } = render(<MobileAppScreen />);

    expect(container).toBeEmptyDOMElement();
  });

  // The app bar is this screen's WindowChromeHost. Before it provided
  // WindowChromeContext, content's useWindowChromeSync call fell through to
  // NOOP_CHROME and every window's refresh button existed on desktop and
  // silently did not on mobile.
  describe("as the window chrome host", () => {
    it("surfaces the content's refresh control in the app bar", async () => {
      const user = userEvent.setup();
      vi.mocked(useDesktopWindows).mockReturnValue(
        createDesktopWindowsStub({ layout: LAYOUT }),
      );
      render(<MobileAppScreen />);

      await user.click(
        await screen.findByRole("button", { name: "Refresh Sessions" }),
      );

      expect(refetchFor(SessionsDocument)).toHaveBeenCalled();
    });

    it("disables refresh while the content is fetching", async () => {
      sessionsFetching = true;
      vi.mocked(useDesktopWindows).mockReturnValue(
        createDesktopWindowsStub({ layout: LAYOUT }),
      );
      render(<MobileAppScreen />);

      expect(
        await screen.findByRole("button", { name: "Refresh Sessions" }),
      ).toBeDisabled();

      sessionsFetching = false;
    });

    it("offers no refresh for content that registers none", () => {
      vi.mocked(useDesktopWindows).mockReturnValue(
        createDesktopWindowsStub({
          layout: { "entity:1": { ...LAYOUT.sessions } },
          dynamicWindows: {
            "entity:1": { title: "Quiet", content: <p>No chrome here</p> },
          },
        }),
      );
      render(<MobileAppScreen />);

      expect(
        screen.queryByRole("button", { name: /^Refresh/ }),
      ).not.toBeInTheDocument();
    });

    // Mobile renders exactly one app, so without a boundary a throw during
    // render took the nav bar with it and left no way back to the home
    // screen.
    it("contains a throwing app instead of unmounting the shell", () => {
      function Exploding(): never {
        throw new Error("Plugin sheet blew up");
      }
      // The boundary logs the caught error; the test asserts on the
      // rendered fallback, not on console noise.
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      vi.mocked(useDesktopWindows).mockReturnValue(
        createDesktopWindowsStub({
          layout: { "entity:1": { ...LAYOUT.sessions } },
          dynamicWindows: {
            "entity:1": { title: "Boom", content: <Exploding /> },
          },
        }),
      );
      render(<MobileAppScreen />);

      expect(screen.getByRole("alert")).toHaveTextContent(
        "Plugin sheet blew up",
      );
      // The app bar survives, so Back is still reachable.
      expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();

      consoleError.mockRestore();
    });
  });
});
