import type { ReactNode } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { NoteViewWindow } from "./NoteViewWindow";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import { LiveUpdatesContext } from "../lib/LiveUpdatesContext";
import type { LiveChange, LiveUpdatesValue } from "../lib/LiveUpdatesContext";
import {
  CampaignDocument,
  DeleteAttachmentDocument,
  DeleteNoteDocument,
  MeDocument,
  NoteDocument,
  UploadNoteAttachmentDocument,
} from "../gql/graphql";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";
import { useChromeApiState } from "../hooks/useChromeApiState";
import { failRefresh } from "../lib/failQueryStub";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn(), useMutation: vi.fn() };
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

const NOTE = {
  id: "note-1",
  campaignId: "camp-1",
  authorId: CURRENT_USER_ID,
  title: "Ambush at the docks",
  content: "The [[Carlos Mendoza]] crew hit us near [[Downtown]].",
  visibility: "SHARED",
  recipientIds: [] as string[],
  createdAt: "2026-02-01T00:00:00.000Z",
  updatedAt: "2026-02-03T00:00:00.000Z",
  linkedEntities: [
    {
      id: "e-1",
      name: "Carlos Mendoza",
      type: "Character",
      category: "CHARACTER",
      description: "A Glassmaker regent",
      image: null,
      color: null,
      visibility: "PUBLIC",
    },
    {
      id: "e-2",
      name: "Downtown",
      type: "Location",
      category: "LOCATION",
      description: null,
      image: null,
      color: null,
      visibility: "PUBLIC",
    },
  ],
  linkedNotes: [] as { id: string; title: string }[],
  children: [] as {
    id: string;
    authorId: string;
    title: string;
    content: string;
    visibility: string;
  }[],
  backlinks: [{ id: "note-2", title: "Session 4 recap" }],
  attachments: [
    {
      id: "att-1",
      url: "/uploads/note-1/map.png",
      fileName: "map.png",
      mimeType: "image/png",
      sizeBytes: 2048,
      createdAt: "2026-02-02T00:00:00.000Z",
    },
  ],
};

function setupMocks({
  members = ownerMembers,
  note = NOTE,
  uploadAttachment = vi
    .fn()
    .mockResolvedValue({ data: { uploadNoteAttachment: { id: "att-2" } } }),
  deleteAttachment = vi
    .fn()
    .mockResolvedValue({ data: { deleteAttachment: true } }),
  deleteNote = vi.fn().mockResolvedValue({ data: { deleteNote: true } }),
  deleteNoteState = { fetching: false, error: undefined, stale: false },
  reexecuteNote = vi.fn(),
  noteFetching = false,
} = {}) {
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
          data: { campaign: { id: "camp-1", name: "Campaign", members } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    if (args.query === NoteDocument) {
      return [
        { data: { note }, fetching: noteFetching, stale: false },
        reexecuteNote,
      ];
    }
    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === UploadNoteAttachmentDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        uploadAttachment,
      ];
    }
    if (document === DeleteAttachmentDocument) {
      return [
        { fetching: false, error: undefined, stale: false },
        deleteAttachment,
      ];
    }
    if (document === DeleteNoteDocument) {
      return [deleteNoteState, deleteNote];
    }
    throw new Error("Unexpected mutation in test");
  }) as never);

  return { uploadAttachment, deleteAttachment, deleteNote, reexecuteNote };
}

function setupDesktopWindows() {
  const openWindow = vi.fn();
  vi.mocked(useDesktopWindows).mockReturnValue(
    createDesktopWindowsStub({ openWindow }),
  );
  return { openWindow };
}

// The delete action lives in the window's titlebar, which the stub below
// throws away. This host renders it instead, using the same useChromeApiState
// the real hosts do — including the "children as a stable prop" bailout that
// keeps a titlebar registration from re-registering itself forever.
function ChromeHost({ children }: { children: ReactNode }) {
  const { chromeApi, titleBarAction } = useChromeApiState();

  return (
    <>
      <div>{titleBarAction}</div>
      <WindowChromeContext.Provider value={chromeApi}>
        {children}
      </WindowChromeContext.Provider>
    </>
  );
}

function renderWindowWithTitleBar() {
  render(
    <ChromeHost>
      <NoteViewWindow noteId="note-1" campaignId="camp-1" />
    </ChromeHost>,
  );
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
      <NoteViewWindow noteId="note-1" campaignId="camp-1" />
    </WindowChromeContext.Provider>,
  );
  return chromeApi;
}

describe("NoteViewWindow", () => {
  it("stays up, and offers a retry, when only a refresh failed", async () => {
    setupMocks();
    setupDesktopWindows();
    const reexecute = failRefresh(NoteDocument);
    renderWindow();

    expect(screen.getByText("map.png")).toBeInTheDocument();
    expect(screen.getByText(/couldn't refresh the note/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: "network-only" });
  });

  it("keeps the note on screen while it re-reads in the background", () => {
    setupMocks({ noteFetching: true });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.getByRole("heading", { name: NOTE.title }),
    ).toBeInTheDocument();
  });

  it("renders the note as a page, with its title and rendered body", () => {
    setupMocks();
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.getByRole("heading", { name: "Ambush at the docks" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Carlos Mendoza" }),
    ).toBeInTheDocument();
  });

  it("opens the entity window when an inline [[link]] is followed", async () => {
    setupMocks();
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("link", { name: "Downtown" }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "entity:e-2", title: "Downtown" }),
    );
  });

  it("opens a note window from a backlink", async () => {
    setupMocks();
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("button", { name: "Session 4 recap" }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "note:note-2", title: "Session 4 recap" }),
    );
  });

  it("opens the separate edit window rather than editing in place", async () => {
    setupMocks();
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("button", { name: "Edit note" }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "note-form:note-1",
        title: "Edit: Ambush at the docks",
      }),
    );
  });

  it("lists attachments with a link to the stored file", () => {
    setupMocks();
    setupDesktopWindows();
    renderWindow();

    expect(screen.getByText("map.png")).toBeInTheDocument();
    expect(screen.getByText("2 KB")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /map\.png/ })).toHaveAttribute(
      "href",
      expect.stringContaining("/uploads/note-1/map.png"),
    );
  });

  it("uploads an attachment and refetches the note", async () => {
    const { uploadAttachment, reexecuteNote } = setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    const file = new File(["x"], "handout.png", { type: "image/png" });
    await user.upload(screen.getByLabelText("Attachment file"), file);

    expect(uploadAttachment).toHaveBeenCalledWith({ noteId: "note-1", file });
    expect(reexecuteNote).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("rejects a file over the 5MB store limit before uploading it", async () => {
    const { uploadAttachment } = setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    const large = new File(["x"], "big.png", { type: "image/png" });
    Object.defineProperty(large, "size", { value: 6 * 1024 * 1024 });
    await user.upload(screen.getByLabelText("Attachment file"), large);

    expect(uploadAttachment).not.toHaveBeenCalled();
    expect(
      screen.getByText("File size exceeds the maximum limit of 5MB."),
    ).toBeInTheDocument();
  });

  it("deletes an attachment and refetches", async () => {
    const { deleteAttachment, reexecuteNote } = setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Delete attachment map.png" }),
    );

    expect(deleteAttachment).toHaveBeenCalledWith({ id: "att-1" });
    expect(reexecuteNote).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("hides editing and attachment controls from a player who does not own the note", () => {
    setupMocks({
      members: playerMembers,
      note: { ...NOTE, authorId: "someone-else" },
    });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.queryByRole("button", { name: "Edit note" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Attach image" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Delete attachment/ }),
    ).not.toBeInTheDocument();
    // Reading is still allowed.
    expect(
      screen.getByRole("heading", { name: "Ambush at the docks" }),
    ).toBeInTheDocument();
  });

  it("lets a player file a sub-note under a note they can only read", async () => {
    setupMocks({
      members: playerMembers,
      note: { ...NOTE, authorId: "someone-else" },
    });
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    // They can't edit it...
    expect(
      screen.queryByRole("button", { name: "Edit note" }),
    ).not.toBeInTheDocument();
    // ...but they can annotate it, which the API allows on view rights.
    await user.click(screen.getByRole("button", { name: "Add sub-note" }));

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "note-form:new:child-note-1",
        title: "New Note under: Ambush at the docks",
      }),
    );
  });

  it("lists existing sub-notes and opens one when clicked", async () => {
    setupMocks({
      note: {
        ...NOTE,
        children: [
          {
            id: "note-3",
            authorId: CURRENT_USER_ID,
            title: "My theory about the docks",
            content: "private thoughts",
            visibility: "PRIVATE",
          },
        ],
      },
    });
    const { openWindow } = setupDesktopWindows();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "My theory about the docks" }),
    );

    expect(openWindow).toHaveBeenCalledWith(
      expect.objectContaining({ id: "note:note-3" }),
    );
  });

  it("hides the sub-note action from an Observer", () => {
    setupMocks({
      members: [
        {
          userId: CURRENT_USER_ID,
          role: "OBSERVER",
          user: { id: CURRENT_USER_ID, displayName: "observer" },
        },
      ],
      note: { ...NOTE, authorId: "someone-else" },
    });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.queryByRole("button", { name: "Add sub-note" }),
    ).not.toBeInTheDocument();
  });

  it("lets a player manage their own note", () => {
    setupMocks({ members: playerMembers });
    setupDesktopWindows();
    renderWindow();

    expect(
      screen.getByRole("button", { name: "Edit note" }),
    ).toBeInTheDocument();
  });

  // Deleting a note used to be reachable only from the Notes window's row
  // strip. That window retired into Explorer, which browses notes but doesn't
  // act on them — so the action moved here, to the note's own titlebar, where
  // EntityWindow and EventWindow already keep theirs.
  it("deletes the note from the titlebar and closes its window", async () => {
    const { deleteNote } = setupMocks();
    const closeWindow = vi.fn();
    vi.mocked(useDesktopWindows).mockReturnValue(
      createDesktopWindowsStub({ closeWindow }),
    );
    const user = userEvent.setup();
    renderWindowWithTitleBar();

    await user.click(screen.getByRole("button", { name: "Delete note" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(deleteNote).toHaveBeenCalledWith({ id: "note-1" });
    // The id useOpenNoteWindow assigns — showing a note that no longer exists
    // is worse than showing nothing.
    expect(closeWindow).toHaveBeenCalledWith("note:note-1");
  });

  // The API cascades: NoteService walks the subtree because a soft delete
  // never fires the schema's ON DELETE CASCADE. The row strip this replaced
  // never said so, and a two-click confirm had nowhere to say it.
  it("warns that sub-notes go with the note", async () => {
    setupMocks({
      note: {
        ...NOTE,
        children: [
          {
            id: "note-3",
            authorId: CURRENT_USER_ID,
            title: "Docks blueprint",
            content: "",
            visibility: "SHARED",
          },
        ],
      },
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindowWithTitleBar();

    await user.click(screen.getByRole("button", { name: "Delete note" }));

    expect(screen.getByRole("dialog")).toHaveTextContent(
      /1 sub-note you can edit goes with it/,
    );
  });

  // The server only deletes descendants the caller can edit; the rest are
  // moved up a level. A player's own note with a Storyteller's sub-note must
  // not be announced as taking that sub-note down with it.
  it("doesn't count sub-notes the player can't edit, and says they survive", async () => {
    setupMocks({
      members: playerMembers,
      note: {
        ...NOTE,
        children: [
          {
            id: "note-3",
            authorId: "storyteller-1",
            title: "Prep",
            content: "",
            visibility: "SHARED",
          },
        ],
      },
    });
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindowWithTitleBar();

    await user.click(screen.getByRole("button", { name: "Delete note" }));

    const dialog = screen.getByRole("dialog");
    expect(dialog).not.toHaveTextContent(/sub-note.*goes with it/);
    expect(dialog).toHaveTextContent(
      /can't edit are kept and moved up a level/,
    );
  });

  it("does not delete until the confirmation is accepted", async () => {
    const { deleteNote } = setupMocks();
    setupDesktopWindows();
    const user = userEvent.setup();
    renderWindowWithTitleBar();

    await user.click(screen.getByRole("button", { name: "Delete note" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(deleteNote).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("hides the delete action from a player who does not own the note", () => {
    setupMocks({
      members: playerMembers,
      note: { ...NOTE, authorId: "someone-else" },
    });
    setupDesktopWindows();
    renderWindowWithTitleBar();

    expect(
      screen.queryByRole("button", { name: "Delete note" }),
    ).not.toBeInTheDocument();
  });
});

describe("NoteViewWindow live refresh", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function change(
    seq: number,
    resource: LiveChange["resource"],
    id: string | null,
  ): LiveChange {
    return { seq, resource, action: "UPDATED", id, actorUserId: "st" };
  }

  function tree(live: LiveUpdatesValue) {
    return (
      <LiveUpdatesContext.Provider value={live}>
        <NoteViewWindow noteId="note-1" campaignId="camp-1" />
      </LiveUpdatesContext.Provider>
    );
  }

  // Re-reads are coalesced (500ms after the last matching change).
  function settle() {
    act(() => {
      vi.advanceTimersByTime(500);
    });
  }

  it.each([
    ["a linked entity", "ENTITY", "e-1"],
    ["an id-less entity change", "ENTITY", null],
    ["a backlinking note", "NOTE", "note-2"],
    ["the note itself", "NOTE", "note-1"],
  ] as const)("re-reads when %s changes", (_label, resource, id) => {
    const { reexecuteNote } = setupMocks();
    setupDesktopWindows();
    const view = render(tree({ seq: 0, changes: [] }));

    view.rerender(tree({ seq: 1, changes: [change(1, resource, id)] }));
    settle();

    expect(reexecuteNote).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("re-reads when a linked note changes", () => {
    const { reexecuteNote } = setupMocks({
      note: { ...NOTE, linkedNotes: [{ id: "note-3", title: "Handout" }] },
    });
    setupDesktopWindows();
    const view = render(tree({ seq: 0, changes: [] }));

    view.rerender(tree({ seq: 1, changes: [change(1, "NOTE", "note-3")] }));
    settle();

    expect(reexecuteNote).toHaveBeenCalled();
  });

  it("ignores changes to rows it does not render", () => {
    const { reexecuteNote } = setupMocks();
    setupDesktopWindows();
    const view = render(tree({ seq: 0, changes: [] }));

    view.rerender(
      tree({
        seq: 2,
        changes: [
          change(1, "ENTITY", "stranger"),
          change(2, "NOTE", "other-note"),
        ],
      }),
    );
    settle();

    expect(reexecuteNote).not.toHaveBeenCalled();
  });

  it("ignores id-less entity changes when the note links to no entity", () => {
    const { reexecuteNote } = setupMocks({
      note: { ...NOTE, linkedEntities: [] },
    });
    setupDesktopWindows();
    const view = render(tree({ seq: 0, changes: [] }));

    view.rerender(tree({ seq: 1, changes: [change(1, "ENTITY", null)] }));
    settle();

    expect(reexecuteNote).not.toHaveBeenCalled();
  });

  it("coalesces a burst of changes into one re-read", () => {
    const { reexecuteNote } = setupMocks();
    setupDesktopWindows();
    const view = render(tree({ seq: 0, changes: [] }));

    const burst: LiveChange[] = [];
    for (let seq = 1; seq <= 5; seq += 1) {
      burst.push(change(seq, "ENTITY", null));
      view.rerender(tree({ seq, changes: [...burst] }));
      act(() => {
        vi.advanceTimersByTime(100);
      });
    }
    expect(reexecuteNote).not.toHaveBeenCalled();
    settle();

    // One re-read — which useAllNote carries out as one call per page it
    // holds (the note's children and its backlinks).
    const once = reexecuteNote.mock.calls.length;
    expect(once).toBeGreaterThan(0);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(reexecuteNote).toHaveBeenCalledTimes(once);
    expect(once).toBeLessThanOrEqual(2);
  });
});
