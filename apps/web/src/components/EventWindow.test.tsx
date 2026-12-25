import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";
import { CombinedError } from "urql";

import { EventWindow } from "./EventWindow";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import type { WindowChromeApi } from "../lib/WindowChromeContext";
import {
  CampaignDocument,
  EventDocument,
  ForceOpenEventWindowDocument,
  MeDocument,
  RemoveEventImageDocument,
  UploadEventImageDocument,
} from "../gql/graphql";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";
import { failRefresh } from "../lib/failQueryStub";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

vi.mock("../lib/DesktopWindowsContext", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/DesktopWindowsContext")>();
  return { ...actual, useDesktopWindows: vi.fn() };
});

const CURRENT_USER_ID = "user-1";

const ownerMembers = [
  {
    userId: CURRENT_USER_ID,
    role: "OWNER",
    user: { id: CURRENT_USER_ID, displayName: "owner" },
  },
];

const playerMembers = [
  {
    userId: CURRENT_USER_ID,
    role: "PLAYER",
    user: { id: CURRENT_USER_ID, displayName: "player" },
  },
];

const event = {
  id: "event-1",
  campaignId: "camp-1",
  title: "Coterie forms an uneasy alliance",
  description: "They agreed to a truce, for now.",
  occurredAt: "Day 14, after the festival",
  visibility: "PUBLIC",
  sortOrder: 3,
  image: null as string | null,
  sessionId: "sess-1",
  session: { id: "sess-1", sessionNumber: 11, date: "2026-06-29" },
  participants: [
    {
      id: "npc-1",
      name: "Theo Vance",
      type: "NPC",
      category: "CHARACTER",
      description: null,
      image: null,
      color: null,
      visibility: "PUBLIC",
      hiddenFromGraph: false,
    },
  ],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function setupMocks({
  members = ownerMembers,
  eventData = event as unknown,
  error = undefined as CombinedError | undefined,
  fetching = false,
  kind = "CAMPAIGN",
  uploadImage = vi.fn().mockResolvedValue({
    data: {
      uploadEventImage: { id: "event-1", image: "/uploads/event-1/a.png" },
    },
  }),
  removeImage = vi.fn().mockResolvedValue({
    data: { removeEventImage: { id: "event-1", image: null } },
  }),
  forceOpenEventWindow = vi.fn().mockResolvedValue({
    data: { forceOpenEventWindow: { id: "event-1", visibility: "PUBLIC" } },
  }),
} = {}) {
  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === UploadEventImageDocument) {
      return [{ fetching: false, error: undefined, stale: false }, uploadImage];
    }

    if (document === RemoveEventImageDocument) {
      return [{ fetching: false, error: undefined, stale: false }, removeImage];
    }

    if (document === ForceOpenEventWindowDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        forceOpenEventWindow,
      ];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MeDocument) {
      return [
        {
          data: { me: { id: CURRENT_USER_ID, email: "member@example.com" } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }

    if (args.query === CampaignDocument) {
      return [
        {
          data: { campaign: { id: "camp-1", name: "Campaign", kind, members } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }

    if (args.query === EventDocument) {
      return [
        {
          data: eventData === undefined ? undefined : { event: eventData },
          fetching,
          error,
          stale: false,
        },
        vi.fn(),
      ];
    }

    throw new Error("Unexpected query in test");
  }) as never);

  return { uploadImage, removeImage, forceOpenEventWindow };
}

function setupDesktopWindows() {
  const openWindow = vi.fn();
  vi.mocked(useDesktopWindows).mockReturnValue(
    createDesktopWindowsStub({ openWindow }),
  );
  return { openWindow };
}

// EventWindow reports its titlebar action (the force-open trigger) up through
// WindowChromeContext rather than rendering it directly — in the real app
// WindowChromeHost's <Window> is what puts that node on screen. This stands in
// for that host: it captures whatever's registered and renders it alongside
// the window content, same as production. Copied from EntityWindow.test.tsx,
// including both stability tricks below, which are load-bearing rather than
// stylistic: useWindowTitleBarAction's effect depends on the action node, and
// EventWindow builds a fresh one every render, so anything that makes
// EventWindow re-render on this state update loops forever.
const WINDOW = <EventWindow eventId="event-1" campaignId="camp-1" />;

function renderWindow() {
  function Harness({ children }: { children: ReactNode }) {
    const [titleBarAction, setTitleBarAction] = useState<ReactNode>(null);
    // Memoized for the same reason WindowChromeHost memoizes its own
    // chromeApi: a fresh object every render would re-render every context
    // consumer on this state update alone.
    const api = useMemo<WindowChromeApi>(
      () => ({
        setLoading: () => {},
        setOnRefresh: () => {},
        setTitleBarAction,
        setHasUnsavedChanges: () => {},
      }),
      [],
    );
    return (
      <WindowChromeContext.Provider value={api}>
        <div>{titleBarAction}</div>
        {/* Passed in as a prop, not constructed inline: React bails out of
            re-rendering a child whose element is referentially identical, so
            this is what stops the registration loop. */}
        {children}
      </WindowChromeContext.Provider>
    );
  }
  render(<Harness>{WINDOW}</Harness>);
}

describe("EventWindow", () => {
  it("renders the event in full, with its label, session and participants", () => {
    setupMocks();
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.getByText("Coterie forms an uneasy alliance"),
    ).toBeInTheDocument();
    expect(screen.getByText("They agreed to a truce, for now.")).toBeVisible();
    expect(screen.getByText("Day 14, after the festival")).toBeVisible();
    expect(screen.getByText("Session #11")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Theo Vance" }),
    ).toBeInTheDocument();
  });

  it("badges an event the table cannot see", () => {
    setupMocks({ eventData: { ...event, visibility: "STORYTELLER" } });
    setupDesktopWindows();
    renderWindow();

    expect(screen.getByText("Storyteller only")).toBeInTheDocument();
  });

  it("opens a participant's entity window", async () => {
    setupMocks();
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("button", { name: "Theo Vance" }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "entity:npc-1" }),
    );
  });

  it("offers Edit to a writer, landing on the shared event-form window", async () => {
    setupMocks();
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("button", { name: /Edit/ }));

    // The same id TimelineWindow and the entity Timeline tab use, so all
    // three reach one form window rather than three copies.
    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "event-form:event-1" }),
    );
  });

  it("hides Edit from a Player", () => {
    setupMocks({ members: playerMembers });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.queryByRole("button", { name: /Edit/ }),
    ).not.toBeInTheDocument();
  });

  describe("image", () => {
    const withImage = { ...event, image: "/uploads/event-1/scene.png" };

    it("renders through resolveUploadUrl, since /uploads is on the API origin", () => {
      setupMocks({ eventData: withImage });
      setupDesktopWindows();
      renderWindow();

      // A bare path would 404 in dev, where the web and API origins differ.
      const image = screen.getByRole("presentation");
      expect(image.getAttribute("src")).toContain("/uploads/event-1/scene.png");
    });

    it("offers an upload to a writer when there is no image yet", () => {
      setupMocks();
      setupDesktopWindows();
      renderWindow();

      expect(
        screen.getByRole("button", { name: /Add an image/ }),
      ).toBeInTheDocument();
    });

    it("offers a Player neither upload nor remove", () => {
      setupMocks({ members: playerMembers, eventData: withImage });
      setupDesktopWindows();
      renderWindow();

      expect(
        screen.queryByRole("button", { name: /Add an image|Replace image/ }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Remove image" }),
      ).not.toBeInTheDocument();
    });

    // The same affordance an entity portrait has, and the way an event's
    // illustration reaches the table: the window it opens is where the
    // Storyteller's "Show to players" action lives.
    it("opens the full-size image window when the illustration is clicked", async () => {
      setupMocks({ eventData: withImage });
      const { openWindow } = setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(
        screen.getByRole("button", {
          name: "View full image for Coterie forms an uneasy alliance",
        }),
      );

      expect(openWindow).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "image:event-event-1",
          title: "Coterie forms an uneasy alliance — Image",
        }),
      );
    });

    // A Player may look at the picture full size too — only the share action
    // inside that window is Storyteller-tier, and ImageWindow gates that
    // itself.
    it("lets a Player open it full size as well", async () => {
      setupMocks({ members: playerMembers, eventData: withImage });
      const { openWindow } = setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(
        screen.getByRole("button", {
          name: "View full image for Coterie forms an uneasy alliance",
        }),
      );

      expect(openWindow).toHaveBeenCalledTimes(1);
    });

    // The push carries the stored path, so the server can confirm the file
    // belongs to this campaign before it mints a grant over it.
    it("hands that window the stored path and the campaign, so it can be shared", async () => {
      setupMocks({ eventData: withImage });
      const { openWindow } = setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(
        screen.getByRole("button", {
          name: "View full image for Coterie forms an uneasy alliance",
        }),
      );

      const request = vi.mocked(openWindow).mock.calls[0][0] as {
        render: () => {
          props: { share?: { campaignId: string; imagePath: string } };
        };
      };
      expect(request.render().props.share).toMatchObject({
        campaignId: "camp-1",
        imagePath: "/uploads/event-1/scene.png",
      });
    });

    it("clears the image on remove", async () => {
      const { removeImage } = setupMocks({ eventData: withImage });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Remove image" }));
      // One click only arms it: the button sits beside Replace and has no undo.
      expect(removeImage).not.toHaveBeenCalled();

      await user.click(
        screen.getByRole("button", { name: "Confirm removing the image" }),
      );

      expect(removeImage).toHaveBeenCalledWith({ eventId: "event-1" });
    });

    it("keeps the image when the removal is cancelled", async () => {
      const { removeImage } = setupMocks({ eventData: withImage });
      setupDesktopWindows();
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Remove image" }));
      await user.click(screen.getByRole("button", { name: "Keep the image" }));

      expect(removeImage).not.toHaveBeenCalled();
      expect(
        screen.getByRole("button", { name: "Remove image" }),
      ).toBeInTheDocument();
    });
  });

  // Not a hypothetical: Query.event throws FORBIDDEN for a Player on a
  // STORYTELLER event, so a window restored from before the Storyteller hid
  // it lands here rather than rendering blank.
  it("explains itself when the event is no longer viewable", () => {
    setupMocks({
      eventData: undefined,
      error: new CombinedError({
        graphQLErrors: [
          {
            message: "You cannot view this event.",
            extensions: { code: "FORBIDDEN" },
          },
        ],
      }),
    });
    setupDesktopWindows();
    renderWindow();

    expect(screen.getByText("You cannot view this event.")).toBeInTheDocument();
  });

  it("reports a deleted event rather than rendering nothing", () => {
    setupMocks({ eventData: null });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.getByText("This event is no longer available."),
    ).toBeInTheDocument();
  });
});

describe("EventWindow force-open (titlebar action)", () => {
  it("hides the trigger from a Player", () => {
    setupMocks({ members: playerMembers });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.queryByRole("button", { name: "Open for player(s)" }),
    ).not.toBeInTheDocument();
  });

  it("shows the trigger for a Storyteller-tier writer", () => {
    setupMocks();
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.getByRole("button", { name: "Open for player(s)" }),
    ).toBeInTheDocument();
  });

  // A scenario workspace has no players to push to, and the API rejects the
  // mutation there outright — showing a control that can only fail would be
  // an invitation to permanently reveal a prep event to nobody.
  it("hides the trigger in a scenario workspace", () => {
    setupMocks({ kind: "SCENARIO" });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.queryByRole("button", { name: "Open for player(s)" }),
    ).not.toBeInTheDocument();
  });

  it("sends forceOpenEventWindow for this event with an 'all players' target", async () => {
    const { forceOpenEventWindow } = setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Open for player(s)" }),
    );
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(forceOpenEventWindow).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        eventId: "event-1",
        target: { allPlayers: true, userIds: [] },
      },
    });
  });

  it("warns before revealing a Storyteller-only event", async () => {
    setupMocks({ eventData: { ...event, visibility: "STORYTELLER" } });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Open for player(s)" }),
    );

    expect(screen.getByText(/makes it public/i)).toBeInTheDocument();
  });

  it("shows no warning for an event that is already public", async () => {
    setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Open for player(s)" }),
    );

    expect(screen.queryByText(/makes it public/i)).not.toBeInTheDocument();
  });

  it("stays up, and offers a retry, when only a refresh failed", async () => {
    setupMocks();
    setupDesktopWindows();
    const reexecute = failRefresh(EventDocument);
    renderWindow();

    expect(
      screen.getByText("Coterie forms an uneasy alliance"),
    ).toBeInTheDocument();
    expect(screen.getByText(/couldn't refresh the event/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: "network-only" });
  });
});
