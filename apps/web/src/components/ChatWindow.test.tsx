import { failQuery } from "../lib/failQueryStub";
import {
  act,
  fireEvent,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useClient, useMutation, useQuery, useSubscription } from "urql";

import { ChatWindow } from "./ChatWindow";
import type { ChatMessageRow } from "./ChatWindow";
import { ChatFeedContext, useChatFeedState } from "../lib/ChatFeedContext";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import {
  CampaignChatMessagesDocument,
  CampaignChatRevisionsSinceDocument,
  DeleteChatMessageDocument,
  EditChatMessageDocument,
  UnreadChatCountDocument,
  CampaignDocument,
  MeDocument,
  OnCampaignChatMessageChangedDocument,
  OnCampaignChatMessageDocument,
  MarkChatReadDocument,
  SendChatMessageDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return {
    ...actual,
    useClient: vi.fn(),
    useMutation: vi.fn(),
    useQuery: vi.fn(),
    useSubscription: vi.fn(),
  };
});

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useParams: () => ({ id: "camp-1" }) };
});

const CURRENT_USER_ID = "user-1";

const OTHER_USER_ID = "user-2";

function makeMembers(role: string) {
  return [
    {
      userId: CURRENT_USER_ID,
      role,
      user: { id: CURRENT_USER_ID, displayName: "player" },
    },
    {
      userId: OTHER_USER_ID,
      role: "PLAYER",
      user: { id: OTHER_USER_ID, displayName: "marcus" },
    },
  ];
}

function makeMessage(
  id: string,
  body: string,
  createdAt = "2026-06-01T10:00:00.000Z",
  authorUserId = CURRENT_USER_ID,
): ChatMessageRow {
  return {
    id,
    authorUserId,
    author: {
      userId: authorUserId,
      user: { id: authorUserId, displayName: `user-${authorUserId}` },
    },
    body,
    visibility: "PARTY",
    inCharacter: false,
    recipients: [],
    createdAt,
    editedAt: null,
    deletedAt: null,
    cursor: `${createdAt}|${id}`,
  };
}

function makeStorytellerMessage(id: string, body: string): ChatMessageRow {
  return { ...makeMessage(id, body), visibility: "STORYTELLER" };
}

function makeWhisper(
  id: string,
  body: string,
  to: Array<{ userId: string; displayName: string }>,
): ChatMessageRow {
  return {
    ...makeMessage(id, body),
    visibility: "WHISPER",
    recipients: to.map((recipient) => ({
      userId: recipient.userId,
      user: { id: recipient.userId, displayName: recipient.displayName },
    })),
  };
}

function setupMocks({
  role = "PLAYER",
  page = { messages: [], hasMore: false } as {
    messages: ChatMessageRow[];
    hasMore: boolean;
    nextCursor?: string | null;
  },
  liveMessages = undefined as ChatMessageRow[] | undefined,
  sendChatMessage = vi
    .fn()
    .mockResolvedValue({ data: { sendChatMessage: { id: "new-message" } } }),
  sendState = { fetching: false, error: undefined, stale: false },
  editChatMessage = vi.fn().mockResolvedValue({
    data: { editChatMessage: { id: "m1" } },
  }),
  editState = { fetching: false, error: undefined, stale: false },
  deleteChatMessage = vi.fn().mockResolvedValue({
    data: { deleteChatMessage: { id: "m1" } },
  }),
  deleteState = { fetching: false, error: undefined, stale: false },
} = {}) {
  // Each result tuple is built once here rather than inside the
  // mockImplementation closure: a real urql hook only hands back a new `data`
  // reference when new data actually arrives, and the feed hook's
  // adjust-during-render page merge would loop forever against a fresh
  // object on every render (same pitfall noted in DiceRollsWindow.test.tsx).
  const meResult = {
    data: { me: { id: CURRENT_USER_ID, email: "player@example.com" } },
    fetching: false,
    stale: false,
  };
  const campaignResult = {
    data: {
      campaign: { id: "camp-1", name: "Campaign", members: makeMembers(role) },
    },
    fetching: false,
    stale: false,
  };
  const pageResult = {
    data: {
      campaignChatMessages: {
        nextCursor: null,
        ...page,
        syncedAt: "2026-06-01T12:00:00.000Z",
      },
    },
    fetching: false,
    stale: false,
  };
  const reexecutePageQuery = vi.fn();
  // Built once outside the closure: the hook resets its locally-counted
  // unread whenever this result's identity changes.
  const unreadResult = {
    data: {
      unreadChatCount: { count: 0, capped: false, countedThrough: null },
    },
    fetching: false,
    stale: false,
  };
  const liveResult = { data: liveMessages, fetching: false, stale: false };
  const liveRevisionResult = { data: undefined, fetching: false, stale: false };

  const clientQuery = vi.fn().mockImplementation((document: unknown) => ({
    toPromise: vi.fn().mockResolvedValue({
      data:
        document === CampaignChatRevisionsSinceDocument
          ? {
              campaignChatRevisionsSince: {
                messages: [],
                hasMore: false,
                syncedAt: "2026-06-01T12:00:00.000Z",
              },
            }
          : {
              campaignChatMessagesSince: {
                messages: [],
                hasMore: false,
                syncedAt: "2026-06-01T12:00:00.000Z",
              },
            },
    }),
  }));
  vi.mocked(useClient).mockReturnValue({
    query: clientQuery,
  } as never);

  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MeDocument) {
      return [meResult, vi.fn()];
    }
    if (args.query === CampaignDocument) {
      return [campaignResult, vi.fn()];
    }
    if (args.query === CampaignChatMessagesDocument) {
      return [pageResult, reexecutePageQuery];
    }
    if (args.query === UnreadChatCountDocument) {
      return [unreadResult, vi.fn()];
    }

    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useSubscription).mockImplementation(((args: { query: unknown }) => {
    if (args.query === OnCampaignChatMessageDocument) {
      return [liveResult, vi.fn()];
    }
    if (args.query === OnCampaignChatMessageChangedDocument) {
      return [liveRevisionResult, vi.fn()];
    }

    throw new Error("Unexpected subscription in test");
  }) as never);

  const markChatRead = vi.fn().mockResolvedValue({ data: {} });
  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === SendChatMessageDocument) {
      return [sendState, sendChatMessage];
    }
    if (document === EditChatMessageDocument) {
      return [editState, editChatMessage];
    }
    if (document === DeleteChatMessageDocument) {
      return [deleteState, deleteChatMessage];
    }
    if (document === MarkChatReadDocument) {
      return [{ fetching: false, stale: false }, markChatRead];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  return {
    sendChatMessage,
    editChatMessage,
    deleteChatMessage,
    clientQuery,
    markChatRead,
    campaignResult,
  };
}

// Stands in for CampaignDesktopPage, which owns the feed and provides it.
function Desk({ children }: { children: React.ReactNode }) {
  const feed = useChatFeedState({ campaignId: "camp-1", enabled: true });
  return (
    <ChatFeedContext.Provider value={feed}>{children}</ChatFeedContext.Provider>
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
      <MemoryRouter>
        {/* The feed lives above the window now (see ChatFeedContext), so the
            window can't be rendered without it. */}
        <Desk>
          <ChatWindow />
        </Desk>
      </MemoryRouter>
    </WindowChromeContext.Provider>,
  );
  return chromeApi;
}

describe("ChatWindow", () => {
  it("shows an empty state when nothing has been said", () => {
    setupMocks();
    renderWindow();

    expect(screen.getByText("No messages yet.")).toBeInTheDocument();
  });

  it("renders a message with its author and body", () => {
    setupMocks({
      page: {
        messages: [makeMessage("m1", "The door is unlocked.")],
        hasMore: false,
      },
    });
    renderWindow();

    expect(screen.getByText("The door is unlocked.")).toBeInTheDocument();
    expect(screen.getByText(`user-${CURRENT_USER_ID}`)).toBeInTheDocument();
  });

  it("merges live messages with history and dedupes by id", () => {
    const shared = makeMessage("m1", "from history");
    setupMocks({
      page: { messages: [shared], hasMore: false },
      liveMessages: [shared, makeMessage("m2", "from the stream")],
    });
    renderWindow();

    expect(screen.getAllByText("from history")).toHaveLength(1);
    expect(screen.getByText("from the stream")).toBeInTheDocument();
  });

  /**
   * The ordering property the (createdAt, id) cursor exists for. Both
   * messages share a timestamp, so a createdAt-only sort could put them in
   * either order; sorting on the cursor is deterministic and matches the
   * server's own page order.
   */
  it("orders messages newest-first, breaking timestamp ties on id", () => {
    const at = "2026-06-01T10:00:00.000Z";
    setupMocks({
      page: {
        messages: [
          makeMessage("m-b", "second", at),
          makeMessage("m-a", "first", at),
          makeMessage("m-c", "third", "2026-06-01T10:00:01.000Z"),
        ],
        hasMore: false,
      },
    });
    renderWindow();

    const bodies = screen
      .getAllByRole("listitem")
      .map(
        (item) => within(item).queryByText(/first|second|third/)?.textContent,
      )
      .filter(Boolean);

    expect(bodies).toEqual(["third", "second", "first"]);
  });

  it("sends the trimmed draft and clears the composer", async () => {
    const user = userEvent.setup();
    const { sendChatMessage } = setupMocks();
    renderWindow();

    const field = screen.getByLabelText("Message");
    await user.type(field, "  hello table  ");
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(sendChatMessage).toHaveBeenCalledWith({
        input: {
          campaignId: "camp-1",
          body: "hello table",
          visibility: "PARTY",
          recipientUserIds: undefined,
          inCharacter: false,
        },
      });
    });
    expect(field).toHaveValue("");
  });

  it("sends on Enter and inserts a newline on Shift+Enter", async () => {
    const user = userEvent.setup();
    const { sendChatMessage } = setupMocks();
    renderWindow();

    const field = screen.getByLabelText("Message");
    await user.type(field, "line one{Shift>}{Enter}{/Shift}line two");

    expect(sendChatMessage).not.toHaveBeenCalled();
    expect(field).toHaveValue("line one\nline two");

    await user.type(field, "{Enter}");

    await waitFor(() => {
      expect(sendChatMessage).toHaveBeenCalledWith({
        input: {
          campaignId: "camp-1",
          body: "line one\nline two",
          visibility: "PARTY",
          recipientUserIds: undefined,
          inCharacter: false,
        },
      });
    });
  });

  it("restores the draft when the send fails, rather than losing it", async () => {
    const user = userEvent.setup();
    const sendChatMessage = vi
      .fn()
      .mockResolvedValue({ data: undefined, error: new Error("nope") });
    setupMocks({ sendChatMessage });
    renderWindow();

    const field = screen.getByLabelText("Message");
    await user.type(field, "important thing");
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(field).toHaveValue("important thing"));
  });

  it("keeps a line typed while a failed send was in flight", async () => {
    const user = userEvent.setup();
    let fail: (value: unknown) => void = () => {};
    const sendChatMessage = vi.fn(
      () =>
        new Promise((resolve) => {
          fail = resolve;
        }),
    );
    setupMocks({ sendChatMessage });
    renderWindow();

    const field = screen.getByLabelText("Message");
    await user.type(field, "first line");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await user.type(field, "second line");
    await act(async () => {
      fail({ data: undefined, error: new Error("nope") });
    });

    await waitFor(() => expect(field).toHaveValue("first line\nsecond line"));
  });

  it("does not send an empty or whitespace-only draft", async () => {
    const user = userEvent.setup();
    const { sendChatMessage } = setupMocks();
    renderWindow();

    await user.type(screen.getByLabelText("Message"), "   ");
    await user.type(screen.getByLabelText("Message"), "{Enter}");

    expect(sendChatMessage).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("blocks a draft over the 2000-character limit", async () => {
    const user = userEvent.setup();
    const { sendChatMessage } = setupMocks();
    renderWindow();

    const field = screen.getByLabelText("Message");
    await user.click(field);
    await user.paste("a".repeat(2001));

    expect(screen.getByText("2001/2000")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();

    await user.type(field, "{Enter}");
    expect(sendChatMessage).not.toHaveBeenCalled();
  });

  // The server trims before it measures, so surrounding whitespace must not
  // push a draft that fits over the limit here either.
  it("measures the trimmed draft against the limit, as the server does", async () => {
    const user = userEvent.setup();
    const { sendChatMessage } = setupMocks();
    renderWindow();

    const field = screen.getByLabelText("Message");
    await user.click(field);
    await user.paste(`  ${"a".repeat(2000)}  `);

    expect(screen.getByText("2000/2000")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(sendChatMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ body: "a".repeat(2000) }),
      }),
    );
  });

  // Mirrors the server's SEND_CHAT_MESSAGE gate: an OBSERVER reads the
  // conversation but is never offered a composer that would only fail.
  it("hides the composer from an OBSERVER", () => {
    setupMocks({
      role: "OBSERVER",
      page: { messages: [makeMessage("m1", "hello")], hasMore: false },
    });
    renderWindow();

    expect(screen.getByText("hello")).toBeInTheDocument();
    expect(screen.queryByLabelText("Message")).not.toBeInTheDocument();
    expect(
      screen.getByText(/Observers can read the table's chat/),
    ).toBeInTheDocument();
  });

  it("renders a message body as text, never as markup", () => {
    setupMocks({
      page: {
        messages: [makeMessage("m1", "<img src=x onerror=alert(1)>")],
        hasMore: false,
      },
    });
    renderWindow();

    // The body arrives as one text node, and no element was parsed out of
    // it — JSX escaped it, which is the whole defence here.
    expect(
      screen.getByText("<img src=x onerror=alert(1)>"),
    ).toBeInTheDocument();
    expect(document.body.querySelector("img")).toBeNull();
  });
});

describe("ChatWindow — channels", () => {
  it("labels a Storyteller message and a whisper in the feed", () => {
    setupMocks({
      role: "STORYTELLER",
      page: {
        messages: [
          makeStorytellerMessage("m1", "behind the screen"),
          makeWhisper("m2", "psst", [
            { userId: OTHER_USER_ID, displayName: "marcus" },
          ]),
        ],
        hasMore: false,
      },
    });
    renderWindow();

    expect(screen.getByText("Storyteller")).toBeInTheDocument();
    expect(screen.getByText(/whisper to marcus/)).toBeInTheDocument();
  });

  // The header is one line of an already dense row, and the recipient list is
  // the only thing in it whose length members control. Uncapped, a whisper to
  // the table ran the label to three or four lines — taller than the message
  // it labels.
  it("names the first two whisper recipients and counts the rest", () => {
    setupMocks({
      role: "STORYTELLER",
      page: {
        messages: [
          makeWhisper("m1", "psst", [
            { userId: "u2", displayName: "marcus" },
            { userId: "u3", displayName: "jen" },
            { userId: "u4", displayName: "constantine" },
            { userId: "u5", displayName: "theo" },
          ]),
        ],
        hasMore: false,
      },
    });
    renderWindow();

    const tag = screen.getByText(/whisper to marcus, jen/);

    expect(tag).toHaveTextContent("whisper to marcus, jen +2 more");
    // Truncated on screen, whole on the title — "who exactly?" stays
    // answerable, which is the thing a whisper label exists for.
    expect(tag).toHaveAttribute(
      "title",
      "whisper to marcus, jen, constantine, theo",
    );
  });

  it("names every recipient when there are few enough to fit", () => {
    setupMocks({
      role: "STORYTELLER",
      page: {
        messages: [
          makeWhisper("m1", "psst", [
            { userId: "u2", displayName: "marcus" },
            { userId: "u3", displayName: "jen" },
          ]),
        ],
        hasMore: false,
      },
    });
    renderWindow();

    expect(screen.getByText("whisper to marcus, jen")).toBeInTheDocument();
    expect(screen.queryByText(/more/)).not.toBeInTheDocument();
  });

  it("offers the Storyteller channel to a writer role", async () => {
    const user = userEvent.setup();
    setupMocks({ role: "STORYTELLER" });
    renderWindow();

    await user.click(screen.getByLabelText("Channel"));

    expect(
      screen.getByRole("option", { name: "Storyteller only" }),
    ).toBeInTheDocument();
  });

  // Mirrors canAuthorChatMessageVisibility: the option isn't offered to a
  // role the server would refuse.
  it("hides the Storyteller channel from a PLAYER", async () => {
    const user = userEvent.setup();
    setupMocks({ role: "PLAYER" });
    renderWindow();

    await user.click(screen.getByLabelText("Channel"));

    expect(
      screen.queryByRole("option", { name: "Storyteller only" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Whisper…" }),
    ).toBeInTheDocument();
  });

  it("sends a whisper to the chosen recipients", async () => {
    const user = userEvent.setup();
    const { sendChatMessage } = setupMocks({ role: "PLAYER" });
    renderWindow();

    await user.click(screen.getByLabelText("Channel"));
    await user.click(screen.getByRole("option", { name: "Whisper…" }));
    await user.click(screen.getByRole("button", { name: "marcus" }));
    await user.type(screen.getByLabelText("Message"), "meet me");
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(sendChatMessage).toHaveBeenCalledWith({
        input: {
          campaignId: "camp-1",
          body: "meet me",
          visibility: "WHISPER",
          recipientUserIds: [OTHER_USER_ID],
          inCharacter: false,
        },
      });
    });
  });

  // The draft outlives the window (a push or a Recents switch unmounts it);
  // the audience it was written for has to come back with it, or Send posts
  // a whisper to the whole table.
  it("restores a whisper's channel along with its draft after a remount", async () => {
    const user = userEvent.setup();
    const { sendChatMessage } = setupMocks({ role: "PLAYER" });
    renderWindow();

    await user.click(screen.getByLabelText("Channel"));
    await user.click(screen.getByRole("option", { name: "Whisper…" }));
    await user.click(screen.getByRole("button", { name: "marcus" }));
    await user.type(
      screen.getByLabelText("Message"),
      "the key is under the mat",
    );
    cleanup();

    renderWindow();
    expect(screen.getByLabelText("Message")).toHaveValue(
      "the key is under the mat",
    );
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(sendChatMessage).toHaveBeenCalledWith({
        input: expect.objectContaining({
          body: "the key is under the mat",
          visibility: "WHISPER",
          recipientUserIds: [OTHER_USER_ID],
        }),
      });
    });
  });

  it("will not send a whisper addressed to nobody", async () => {
    const user = userEvent.setup();
    const { sendChatMessage } = setupMocks({ role: "PLAYER" });
    renderWindow();

    await user.click(screen.getByLabelText("Channel"));
    await user.click(screen.getByRole("option", { name: "Whisper…" }));
    await user.type(screen.getByLabelText("Message"), "meet me");

    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    await user.type(screen.getByLabelText("Message"), "{Enter}");
    expect(sendChatMessage).not.toHaveBeenCalled();
  });

  // Carrying a stale recipient list back into a party message is how someone
  // whispers to the wrong person.
  it("clears recipients when the channel changes", async () => {
    const user = userEvent.setup();
    const { sendChatMessage } = setupMocks({ role: "PLAYER" });
    renderWindow();

    await user.click(screen.getByLabelText("Channel"));
    await user.click(screen.getByRole("option", { name: "Whisper…" }));
    await user.click(screen.getByRole("button", { name: "marcus" }));
    await user.click(screen.getByLabelText("Channel"));
    await user.click(screen.getByRole("option", { name: "Party" }));

    await user.type(screen.getByLabelText("Message"), "out loud");
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(sendChatMessage).toHaveBeenCalledWith({
        input: {
          campaignId: "camp-1",
          body: "out loud",
          visibility: "PARTY",
          recipientUserIds: undefined,
          inCharacter: false,
        },
      });
    });
  });
});

describe("ChatWindow — recipients who are no longer whisperable", () => {
  // The channel is sticky, so a recipient who left the campaign stayed
  // selected with no chip to untick, and every send was refused.
  it("drops a recipient who left the campaign from the whisper", async () => {
    const user = userEvent.setup();
    const { sendChatMessage, campaignResult } = setupMocks({ role: "PLAYER" });
    renderWindow();

    await user.click(screen.getByLabelText("Channel"));
    await user.click(screen.getByRole("option", { name: "Whisper…" }));
    await user.click(screen.getByRole("button", { name: "marcus" }));

    // Marcus leaves; the next render reads the new roster.
    campaignResult.data.campaign.members = makeMembers("PLAYER").filter(
      (member) => member.userId !== OTHER_USER_ID,
    );
    await user.type(screen.getByLabelText("Message"), "still there?");

    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(sendChatMessage).not.toHaveBeenCalled();
  });
});

describe("ChatWindow — older history", () => {
  it("offers an explicit control to load older messages", async () => {
    const user = userEvent.setup();
    setupMocks({
      page: {
        messages: [makeMessage("m1", "hello")],
        hasMore: true,
        nextCursor: "2026-05-01T00:00:00.000Z|older",
      },
    });
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Load older messages" }),
    );

    await waitFor(() => {
      expect(vi.mocked(useQuery)).toHaveBeenCalledWith(
        expect.objectContaining({
          variables: expect.objectContaining({
            before: "2026-05-01T00:00:00.000Z|older",
          }),
        }),
      );
    });
  });

  // A page of history this viewer may not read comes back empty but not
  // finished: that is not "No messages yet", and it must still be pageable.
  it("does not call an empty page that has more history empty", () => {
    setupMocks({
      page: {
        messages: [],
        hasMore: true,
        nextCursor: "2026-05-01T00:00:00.000Z|older",
      },
    });
    renderWindow();

    expect(screen.queryByText("No messages yet.")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Load older messages" }),
    ).toBeInTheDocument();
  });
});

describe("ChatWindow — read state", () => {
  it("marks the newest message read once it has been on screen", async () => {
    vi.useFakeTimers();
    try {
      const { markChatRead } = setupMocks({
        page: {
          messages: [makeMessage("m1", "hello", "2026-06-01T10:00:00.000Z")],
          hasMore: false,
        },
      });
      renderWindow();

      expect(markChatRead).not.toHaveBeenCalled();

      await act(async () => {
        vi.advanceTimersByTime(2000);
      });

      expect(markChatRead).toHaveBeenCalledWith({
        campaignId: "camp-1",
        cursor: "2026-06-01T10:00:00.000Z|m1",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  // A burst of table-talk should settle into one write, not one per line.
  it("does not mark read while messages are still arriving", async () => {
    vi.useFakeTimers();
    try {
      const { markChatRead } = setupMocks({
        page: {
          messages: [makeMessage("m1", "hello", "2026-06-01T10:00:00.000Z")],
          hasMore: false,
        },
      });
      renderWindow();

      await act(async () => {
        vi.advanceTimersByTime(1000);
      });

      expect(markChatRead).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  function setVisibility(state: DocumentVisibilityState) {
    Object.defineProperty(document, "visibilityState", {
      value: state,
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }

  // A message that lands while the tab is in the background has not been
  // seen; marking it read would clear the very badge meant to announce it.
  it("does not mark read while the tab is hidden, and does once it is back", async () => {
    vi.useFakeTimers();
    Object.defineProperty(document, "visibilityState", {
      value: "hidden",
      configurable: true,
    });
    try {
      const { markChatRead } = setupMocks({
        page: {
          messages: [makeMessage("m1", "hello", "2026-06-01T10:00:00.000Z")],
          hasMore: false,
        },
      });
      renderWindow();

      await act(async () => {
        vi.advanceTimersByTime(5000);
      });
      expect(markChatRead).not.toHaveBeenCalled();

      await act(async () => {
        setVisibility("visible");
      });
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      expect(markChatRead).toHaveBeenCalledWith({
        campaignId: "camp-1",
        cursor: "2026-06-01T10:00:00.000Z|m1",
      });
    } finally {
      Object.defineProperty(document, "visibilityState", {
        value: "visible",
        configurable: true,
      });
      vi.useRealTimers();
    }
  });

  // Scrolled up through history, the newest line is out of view and so not
  // read yet; scrolling back down to it is what reads it.
  it("does not mark read while scrolled away from the newest message", async () => {
    vi.useFakeTimers();
    try {
      const { markChatRead } = setupMocks({
        page: {
          messages: [makeMessage("m1", "hello", "2026-06-01T10:00:00.000Z")],
          hasMore: false,
        },
      });
      renderWindow();

      const scroller = screen.getByTestId("chat-scroll");
      const scrollBy = (distance: number) => {
        Object.defineProperty(scroller, "scrollTop", {
          value: -distance,
          configurable: true,
          writable: true,
        });
        fireEvent.scroll(scroller);
      };

      await act(async () => {
        scrollBy(600);
      });
      await act(async () => {
        vi.advanceTimersByTime(5000);
      });
      expect(markChatRead).not.toHaveBeenCalled();

      await act(async () => {
        scrollBy(0);
      });
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      expect(markChatRead).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("marks nothing read in an empty campaign", async () => {
    vi.useFakeTimers();
    try {
      const { markChatRead } = setupMocks();
      renderWindow();

      await act(async () => {
        vi.advanceTimersByTime(5000);
      });

      expect(markChatRead).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("ChatWindow editing and deleting", () => {
  it("doesn't offer Edit on an old message once the author can no longer post", async () => {
    setupMocks({
      role: "OBSERVER",
      page: { messages: [makeMessage("m1", "hello")], hasMore: false },
    });
    renderWindow();

    await screen.findByText("hello");
    expect(
      screen.queryByRole("button", { name: "Edit this message" }),
    ).not.toBeInTheDocument();
  });

  it("holds a Storyteller-only draft after demotion until the writer picks Party", async () => {
    const user = userEvent.setup();
    setupMocks({ role: "STORYTELLER" });
    const chromeApi = {
      setLoading: vi.fn(),
      setOnRefresh: vi.fn(),
      setTitleBarAction: vi.fn(),
      setHasUnsavedChanges: vi.fn(),
    };
    const tree = () => (
      <WindowChromeContext.Provider value={chromeApi}>
        <MemoryRouter>
          <Desk>
            <ChatWindow />
          </Desk>
        </MemoryRouter>
      </WindowChromeContext.Provider>
    );
    const { rerender } = render(tree());
    await user.click(screen.getByLabelText("Channel"));
    await user.click(screen.getByRole("option", { name: "Storyteller only" }));

    const { sendChatMessage } = setupMocks({ role: "PLAYER" });
    rerender(tree());
    await user.type(screen.getByLabelText("Message"), "still here");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(sendChatMessage).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: "Send to Party instead" }),
    );
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(sendChatMessage).toHaveBeenCalledWith({
        input: expect.objectContaining({ visibility: "PARTY" }),
      });
    });
  });

  it("offers edit and delete on the viewer's own message", async () => {
    setupMocks({
      page: { messages: [makeMessage("m1", "hello")], hasMore: false },
    });
    renderWindow();

    expect(
      await screen.findByRole("button", { name: "Edit this message" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Delete this message" }),
    ).toBeInTheDocument();
  });

  // A player may retract their own line and nothing else. Editing someone
  // else's is refused to every role — deleting a message removes a line from
  // the log, editing one replaces it.
  it("offers neither on another member's message to a PLAYER", async () => {
    setupMocks({
      role: "PLAYER",
      page: {
        messages: [
          makeMessage("m1", "hello", "2026-06-01T10:00:00.000Z", OTHER_USER_ID),
        ],
        hasMore: false,
      },
    });
    renderWindow();

    await screen.findByText("hello");
    expect(
      screen.queryByRole("button", { name: "Edit this message" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Delete this message" }),
    ).not.toBeInTheDocument();
  });

  it("offers delete but not edit on another member's message to a STORYTELLER", async () => {
    setupMocks({
      role: "STORYTELLER",
      page: {
        messages: [
          makeMessage("m1", "hello", "2026-06-01T10:00:00.000Z", OTHER_USER_ID),
        ],
        hasMore: false,
      },
    });
    renderWindow();

    expect(
      await screen.findByRole("button", { name: "Delete this message" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit this message" }),
    ).not.toBeInTheDocument();
  });

  it("sends the correction and closes the editor", async () => {
    const user = userEvent.setup();
    const { editChatMessage } = setupMocks({
      page: { messages: [makeMessage("m1", "hello")], hasMore: false },
    });
    renderWindow();

    await user.click(
      await screen.findByRole("button", { name: "Edit this message" }),
    );

    const editor = screen.getByRole("textbox", { name: "Edit message" });
    await user.clear(editor);
    await user.type(editor, "hello there");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(editChatMessage).toHaveBeenCalledWith({
        input: { messageId: "m1", body: "hello there" },
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("textbox", { name: "Edit message" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("leaves the next edit alone when an earlier one lands", async () => {
    const user = userEvent.setup();
    let land: (result: unknown) => void = () => {};
    setupMocks({
      page: {
        messages: [
          makeMessage("m2", "second", "2026-06-01T10:01:00.000Z"),
          makeMessage("m1", "first"),
        ],
        hasMore: false,
      },
      editChatMessage: vi.fn(
        () =>
          new Promise((resolve) => {
            land = resolve;
          }),
      ) as never,
    });
    renderWindow();
    const startEdit = async (body: string) => {
      const row = screen.getByText(body).closest("li")!;
      await user.click(
        within(row).getByRole("button", { name: "Edit this message" }),
      );
      return screen.getByRole("textbox", { name: "Edit message" });
    };

    await user.type(await startEdit("first"), " fixed{Enter}");
    await user.type(await startEdit("second"), ", corrected");
    await act(async () => land({ data: { editChatMessage: { id: "m1" } } }));

    expect(screen.getByRole("textbox", { name: "Edit message" })).toHaveValue(
      "second, corrected",
    );
  });

  it("returns a failed Storyteller line to the Storyteller channel, not Party", async () => {
    const user = userEvent.setup();
    let fail: (result: unknown) => void = () => {};
    setupMocks({
      role: "STORYTELLER",
      sendChatMessage: vi.fn(
        () =>
          new Promise((resolve) => {
            fail = resolve;
          }),
      ) as never,
    });
    renderWindow();
    const pick = async (name: string) => {
      await user.click(screen.getByLabelText("Channel"));
      await user.click(screen.getByRole("option", { name }));
    };

    await pick("Storyteller only");
    await user.type(screen.getByLabelText("Message"), "the butler{Enter}");
    await pick("Party");
    await act(async () => fail({ error: new Error("offline") }));

    expect(screen.getByLabelText("Message")).toHaveValue("the butler");
    expect(screen.getByLabelText("Channel")).toHaveValue("Storyteller only");
  });

  it("abandons the edit on Escape without sending anything", async () => {
    const user = userEvent.setup();
    const { editChatMessage } = setupMocks({
      page: { messages: [makeMessage("m1", "hello")], hasMore: false },
    });
    renderWindow();

    await user.click(
      await screen.findByRole("button", { name: "Edit this message" }),
    );
    await user.type(
      screen.getByRole("textbox", { name: "Edit message" }),
      "{Escape}",
    );

    expect(
      screen.queryByRole("textbox", { name: "Edit message" }),
    ).not.toBeInTheDocument();
    expect(editChatMessage).not.toHaveBeenCalled();
  });

  // Two clicks, like every other destructive action in the app: the first
  // arms the row, the second commits it.
  it("deletes only after the confirmation is clicked", async () => {
    const user = userEvent.setup();
    const { deleteChatMessage } = setupMocks({
      page: { messages: [makeMessage("m1", "hello")], hasMore: false },
    });
    renderWindow();

    await user.click(
      await screen.findByRole("button", { name: "Delete this message" }),
    );
    expect(deleteChatMessage).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: "Confirm delete of this message" }),
    );

    await waitFor(() =>
      expect(deleteChatMessage).toHaveBeenCalledWith({ messageId: "m1" }),
    );
  });

  it("renders a tombstone in place of a retracted message, with no controls", async () => {
    setupMocks({
      page: {
        messages: [
          {
            ...makeMessage("m1", ""),
            deletedAt: "2026-06-01T10:05:00.000Z",
          },
        ],
        hasMore: false,
      },
    });
    renderWindow();

    expect(await screen.findByText("Message deleted")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit this message" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Delete this message" }),
    ).not.toBeInTheDocument();
  });

  it("badges an edited message", async () => {
    setupMocks({
      page: {
        messages: [
          {
            ...makeMessage("m1", "hello there"),
            editedAt: "2026-06-01T10:05:00.000Z",
          },
        ],
        hasMore: false,
      },
    });
    renderWindow();

    expect(await screen.findByText("(edited)")).toBeInTheDocument();
  });

  // A tombstone already says what happened to it; stacking "edited" on top
  // would describe the wrong event.
  it("does not badge a message that was edited and then retracted", async () => {
    setupMocks({
      page: {
        messages: [
          {
            ...makeMessage("m1", ""),
            editedAt: "2026-06-01T10:05:00.000Z",
            deletedAt: "2026-06-01T10:06:00.000Z",
          },
        ],
        hasMore: false,
      },
    });
    renderWindow();

    await screen.findByText("Message deleted");
    expect(screen.queryByText("(edited)")).not.toBeInTheDocument();
  });
});

describe("ChatWindow in-character register", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("sends out of character by default", async () => {
    const user = userEvent.setup();
    const { sendChatMessage } = setupMocks();
    renderWindow();

    await user.type(screen.getByRole("textbox", { name: "Message" }), "hello");
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(sendChatMessage).toHaveBeenCalledWith({
        input: expect.objectContaining({ inCharacter: false }),
      }),
    );
  });

  it("sends in character once the register is chosen", async () => {
    const user = userEvent.setup();
    const { sendChatMessage } = setupMocks();
    renderWindow();

    await user.click(screen.getByRole("checkbox", { name: "In character" }));
    await user.type(
      screen.getByRole("textbox", { name: "Message" }),
      "I draw my revolver",
    );
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(sendChatMessage).toHaveBeenCalledWith({
        input: expect.objectContaining({ inCharacter: true }),
      }),
    );
  });

  // A scene is a run of in-character lines; re-ticking the box for each one is
  // the friction that stops the distinction being marked at all.
  it("remembers the register per campaign across a remount", async () => {
    const user = userEvent.setup();
    setupMocks();
    const first = render(<div />);
    first.unmount();

    renderWindow();
    await user.click(screen.getByRole("checkbox", { name: "In character" }));

    expect(
      JSON.parse(
        window.localStorage.getItem("campaignos:chat.inCharacter") ?? "{}",
      ),
    ).toEqual({ "camp-1": true });
  });

  // Independent axes: the register travels at every visibility, including a
  // whisper — a character can say something quietly.
  it("sends the register with a whisper too", async () => {
    const user = userEvent.setup();
    const { sendChatMessage } = setupMocks({ role: "PLAYER" });
    renderWindow();

    await user.click(screen.getByRole("checkbox", { name: "In character" }));
    await user.click(screen.getByLabelText("Channel"));
    await user.click(screen.getByRole("option", { name: "Whisper…" }));
    await user.click(screen.getByRole("button", { name: "marcus" }));
    await user.type(
      screen.getByLabelText("Message"),
      "meet me behind the chapel",
    );
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(sendChatMessage).toHaveBeenCalledWith({
        input: expect.objectContaining({
          inCharacter: true,
          visibility: "WHISPER",
        }),
      }),
    );
  });

  it("marks an in-character message in the feed", async () => {
    setupMocks({
      page: {
        messages: [
          { ...makeMessage("m1", "I draw my revolver"), inCharacter: true },
        ],
        hasMore: false,
      },
    });
    renderWindow();

    expect(await screen.findByText("in character")).toBeInTheDocument();
  });

  it("leaves an out-of-character message unmarked", async () => {
    setupMocks({
      page: {
        messages: [makeMessage("m1", "sorry, I'd never say that")],
        hasMore: false,
      },
    });
    renderWindow();

    await screen.findByText("sorry, I'd never say that");
    expect(screen.queryByText("in character")).not.toBeInTheDocument();
  });
});

/**
 * The feed is a column-reverse scroller, so "newest" is scrollTop 0 and
 * scrolling back through history moves away from it — the inversion the
 * component's own comments call out, and the thing most likely to be got
 * backwards by a later change.
 */
describe("ChatWindow jump to newest", () => {
  const JUMP_LABEL = "Jump to newest messages";

  function scrollTo(distanceFromNewest: number) {
    const scroller = screen.getByTestId("chat-scroll");

    Object.defineProperty(scroller, "scrollTop", {
      value: -distanceFromNewest,
      configurable: true,
      writable: true,
    });
    fireEvent.scroll(scroller);

    return scroller;
  }

  it("offers no jump button while the newest message is in view", () => {
    setupMocks({
      page: { messages: [makeMessage("m1", "an older line")], hasMore: false },
    });
    renderWindow();

    expect(screen.queryByRole("button", { name: JUMP_LABEL })).toBeNull();
  });

  it("offers one once the reader scrolls back through history", () => {
    setupMocks({
      page: { messages: [makeMessage("m1", "an older line")], hasMore: false },
    });
    renderWindow();

    scrollTo(600);

    expect(screen.getByRole("button", { name: JUMP_LABEL })).toBeVisible();
  });

  it("stays away for a nudge that leaves the newest message in view", () => {
    // Below the threshold. Without this the button would flicker in and out
    // while somebody reads back a line or two.
    setupMocks({
      page: { messages: [makeMessage("m1", "an older line")], hasMore: false },
    });
    renderWindow();

    scrollTo(20);

    expect(screen.queryByRole("button", { name: JUMP_LABEL })).toBeNull();
  });

  it("returns to the newest message and puts itself away", async () => {
    const user = userEvent.setup();
    setupMocks({
      page: { messages: [makeMessage("m1", "an older line")], hasMore: false },
    });
    renderWindow();

    const scroller = scrollTo(600);

    await user.click(screen.getByRole("button", { name: JUMP_LABEL }));

    // 0 is the newest end of a column-reverse scroller, not the oldest.
    expect(scroller.scrollTop).toBe(0);
    expect(screen.queryByRole("button", { name: JUMP_LABEL })).toBeNull();
  });

  it("returns to the newest message when this member sends one", async () => {
    // Otherwise someone who scrolled up to quote an earlier line posts into a
    // feed they cannot see, and it looks like the message never sent.
    const user = userEvent.setup();
    setupMocks({
      page: { messages: [makeMessage("m1", "an older line")], hasMore: false },
    });
    renderWindow();

    const scroller = scrollTo(600);

    await user.type(screen.getByLabelText("Message"), "over here");
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(scroller.scrollTop).toBe(0);
  });
});

describe("ChatWindow — a page that fails to load", () => {
  // It used to replace the whole feed, with no way to try again.
  it("keeps the messages it has and offers a retry", async () => {
    setupMocks({ liveMessages: [makeMessage("m1", "Still here")] });
    const reexecute = failQuery(CampaignChatMessagesDocument);
    renderWindow();

    expect(screen.getByText("Still here")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't reach the server.",
    );
    expect(reexecute).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reexecute).toHaveBeenCalledTimes(1);
  });
});
