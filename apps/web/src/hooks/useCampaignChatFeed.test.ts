import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useClient, useMutation, useQuery, useSubscription } from "urql";

import { connectionStatusStore } from "../lib/connectionStatus";
import {
  LiveUpdatesContext,
  type LiveUpdatesValue,
} from "../lib/LiveUpdatesContext";
import { useCampaignChatFeed } from "./useCampaignChatFeed";
import type { ChatMessageRow } from "./useCampaignChatFeed";
import {
  CampaignChatMessagesDocument,
  CampaignChatMessagesSinceDocument,
  CampaignChatRevisionsSinceDocument,
  OnCampaignChatMessageChangedDocument,
  UnreadChatCountDocument,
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

// The server clock every page read carries, and what the revision catch-up
// measures from. Fixed here because nothing in these tests depends on its
// value, only on it being passed back unchanged.
const SYNCED_AT = "2026-06-01T12:00:00.000Z";

interface MessageOverrides {
  body?: string;
  editedAt?: string | null;
  deletedAt?: string | null;
  authorUserId?: string;
}

function makeMessage(
  id: string,
  createdAt: string,
  {
    body = `body-${id}`,
    editedAt = null,
    deletedAt = null,
    authorUserId = "user-1",
  }: MessageOverrides = {},
): ChatMessageRow {
  return {
    id,
    authorUserId,
    author: {
      userId: authorUserId,
      user: { id: authorUserId, displayName: "player" },
    },
    body,
    visibility: "PARTY",
    inCharacter: false,
    recipients: [],
    createdAt,
    editedAt,
    deletedAt,
    cursor: `${createdAt}|${id}`,
  };
}

interface PageOptions {
  messages: ChatMessageRow[];
  hasMore: boolean;
  nextCursor?: string | null;
}

interface UnreadOptions {
  count: number;
  capped: boolean;
  countedThrough?: string | null;
}

interface SetupOptions {
  page?: PageOptions;
  liveMessages?: ChatMessageRow[];
  since?: PageOptions;
  // Revisions the reconnect catch-up query answers with.
  revisionsSince?: PageOptions;
  // Revisions arriving live on campaignChatMessageChanged.
  liveRevisions?: ChatMessageRow[];
  // The first page is still in flight (no data yet).
  pageLoading?: boolean;
  // The server's authoritative unread count.
  unread?: UnreadOptions;
}

function setup({
  page = { messages: [], hasMore: false },
  liveMessages = undefined,
  since = { messages: [], hasMore: false },
  revisionsSince = { messages: [], hasMore: false },
  liveRevisions = undefined,
  pageLoading = false,
  unread = { count: 0, capped: false, countedThrough: null },
}: SetupOptions = {}) {
  const pageResult = {
    data: pageLoading
      ? undefined
      : {
          campaignChatMessages: {
            nextCursor: null,
            ...page,
            syncedAt: SYNCED_AT,
          },
        },
    fetching: pageLoading,
    stale: false,
  };
  const reexecutePageQuery = vi.fn();
  const liveResult = {
    data: liveMessages,
    fetching: false,
    stale: false,
  };
  const liveRevisionResult = {
    data: liveRevisions,
    fetching: false,
    stale: false,
  };

  // Dispatches on the document, because the catch-up now fires two different
  // queries and a single canned answer would let a test pass while the hook
  // asked the wrong one.
  const clientQuery = vi.fn().mockImplementation((document: unknown) => ({
    toPromise: vi.fn().mockResolvedValue({
      data:
        document === CampaignChatRevisionsSinceDocument
          ? {
              campaignChatRevisionsSince: {
                ...revisionsSince,
                syncedAt: SYNCED_AT,
              },
            }
          : { campaignChatMessagesSince: { ...since, syncedAt: SYNCED_AT } },
    }),
  }));
  vi.mocked(useClient).mockReturnValue({ query: clientQuery } as never);

  // Built once, outside the closure, for the same identity reason as the page
  // result: the hook resets its locally-counted unread whenever this changes.
  const unreadResult = {
    data: { unreadChatCount: { countedThrough: null, ...unread } },
    fetching: false,
    stale: false,
  };
  const reexecuteUnreadQuery = vi.fn();
  const markChatRead = vi.fn().mockResolvedValue({ data: {} });
  vi.mocked(useMutation).mockImplementation((() => [
    { fetching: false, stale: false },
    markChatRead,
  ]) as never);

  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === CampaignChatMessagesDocument) {
      return [pageResult, reexecutePageQuery];
    }
    if (args.query === UnreadChatCountDocument) {
      return [unreadResult, reexecuteUnreadQuery];
    }
    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useSubscription).mockImplementation(((args: { query: unknown }) =>
    args.query === OnCampaignChatMessageChangedDocument
      ? [liveRevisionResult, vi.fn()]
      : [liveResult, vi.fn()]) as never);

  return {
    clientQuery,
    reexecutePageQuery,
    markChatRead,
    reexecuteUnreadQuery,
    liveResult,
  };
}

function renderFeed(currentUserId?: string) {
  return renderHook(() =>
    useCampaignChatFeed({ campaignId: "camp-1", pageSize: 50, currentUserId }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useCampaignChatFeed ordering", () => {
  it("returns messages newest-first, breaking timestamp ties on id", () => {
    const at = "2026-06-01T10:00:00.000Z";
    setup({
      page: {
        messages: [
          makeMessage("m-a", at),
          makeMessage("m-c", "2026-06-01T10:00:01.000Z"),
          makeMessage("m-b", at),
        ],
        hasMore: false,
      },
    });

    const { result } = renderFeed();

    expect(result.current.messages.map((m) => m.id)).toEqual([
      "m-c",
      "m-b",
      "m-a",
    ]);
  });

  it("dedupes a message present in both history and the live stream", () => {
    const shared = makeMessage("m1", "2026-06-01T10:00:00.000Z");
    setup({
      page: { messages: [shared], hasMore: false },
      liveMessages: [shared, makeMessage("m2", "2026-06-01T10:00:01.000Z")],
    });

    const { result } = renderFeed();

    expect(result.current.messages.map((m) => m.id)).toEqual(["m2", "m1"]);
  });
});

describe("useCampaignChatFeed reconnect catch-up", () => {
  it("fetches the gap when the tab becomes visible again", async () => {
    const { clientQuery } = setup({
      page: {
        messages: [makeMessage("m1", "2026-06-01T10:00:00.000Z")],
        hasMore: false,
      },
      since: {
        messages: [makeMessage("m2", "2026-06-01T10:00:05.000Z")],
        hasMore: false,
      },
    });

    const { result } = renderFeed();

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await waitFor(() => {
      expect(clientQuery).toHaveBeenCalledWith(
        CampaignChatMessagesSinceDocument,
        // The newest cursor held, not the oldest — this fills forward.
        {
          campaignId: "camp-1",
          after: "2026-06-01T10:00:00.000Z|m1",
          limit: 50,
        },
        { requestPolicy: "network-only" },
      );
    });

    await waitFor(() => {
      expect(result.current.messages.map((m) => m.id)).toEqual(["m2", "m1"]);
    });
  });

  it("fetches the gap when the browser comes back online", async () => {
    const { clientQuery } = setup({
      page: {
        messages: [makeMessage("m1", "2026-06-01T10:00:00.000Z")],
        hasMore: false,
      },
    });

    renderFeed();

    act(() => {
      window.dispatchEvent(new Event("online"));
    });

    await waitFor(() => expect(clientQuery).toHaveBeenCalled());
  });

  // With nothing loaded there is no gap to fill, and "everything after
  // nothing" would be a full-history replay.
  it("does not fetch a gap when the feed is empty", async () => {
    const { clientQuery } = setup();

    renderFeed();

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    // The decision not to fetch is made synchronously inside the event, so
    // settling the queued microtasks is enough; a fixed sleep only guessed at
    // that, and would pass just as well if the fetch landed after it.
    await act(async () => {
      await Promise.resolve();
    });
    expect(clientQuery).not.toHaveBeenCalled();
  });

  // Loaded and empty is not the same as not loaded: a new campaign's chat
  // that came back empty used to stay blank through a reconnect while the
  // table talked, because nothing ever re-read it.
  it("re-reads an empty feed that had already loaded", async () => {
    const { reexecutePageQuery, reexecuteUnreadQuery } = setup();

    renderFeed();

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await waitFor(() =>
      expect(reexecutePageQuery).toHaveBeenCalledWith({
        requestPolicy: "network-only",
      }),
    );
    expect(reexecuteUnreadQuery).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("leaves a first page that is still loading alone", async () => {
    const { reexecutePageQuery, clientQuery } = setup({ pageLoading: true });

    renderFeed();

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    // The decision not to fetch is made synchronously inside the event, so
    // settling the queued microtasks is enough; a fixed sleep only guessed at
    // that, and would pass just as well if the fetch landed after it.
    await act(async () => {
      await Promise.resolve();
    });
    expect(reexecutePageQuery).not.toHaveBeenCalled();
    expect(clientQuery).not.toHaveBeenCalled();
  });

  // The local count only tallies messages that arrived live, so recovered
  // ones would never reach the badge without the server recounting.
  it("re-reads the unread count after recovering missed messages", async () => {
    const { reexecuteUnreadQuery } = setup({
      page: {
        messages: [makeMessage("m1", "2026-06-01T10:00:00.000Z")],
        hasMore: false,
      },
      since: {
        messages: [makeMessage("m2", "2026-06-01T10:00:05.000Z")],
        hasMore: false,
      },
    });

    const { result } = renderFeed();

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await waitFor(() =>
      expect(result.current.messages.map((m) => m.id)).toEqual(["m2", "m1"]),
    );
    expect(reexecuteUnreadQuery).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  /**
   * A truncated catch-up means the gap outran one page; stitching it on
   * would leave an invisible hole mid-feed, so the feed reloads from the top
   * instead.
   */
  it("reloads from the top when the gap is bigger than one page", async () => {
    const { reexecutePageQuery } = setup({
      page: {
        messages: [makeMessage("m1", "2026-06-01T10:00:00.000Z")],
        hasMore: false,
      },
      since: {
        messages: [makeMessage("m2", "2026-06-01T10:00:05.000Z")],
        hasMore: true,
      },
    });

    const { result } = renderFeed();

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await waitFor(() => {
      expect(reexecutePageQuery).toHaveBeenCalledWith({
        requestPolicy: "network-only",
      });
    });

    // The partial catch-up is discarded rather than merged in.
    expect(result.current.messages.map((m) => m.id)).not.toContain("m2");
  });

  // Replaces a test that drove this through the subscription's `error` setting
  // and then clearing. That inference was correct for the SSE transport this
  // hook was written against and silently stopped being correct when
  // subscriptions moved to a WebSocket: graphql-ws retries inside the client and
  // re-sends the subscription itself, so `sink.error` is never called and the
  // detector never fired. The signal now comes from the socket, via
  // lib/connectionStatus — which is the only layer that actually knows.
  it("fetches the gap when the socket reconnects", async () => {
    const { clientQuery } = setup({
      page: {
        messages: [makeMessage("m1", "2026-06-01T10:00:00.000Z")],
        hasMore: false,
      },
    });

    renderFeed();

    // Mounting is not a reconnect — this client has missed nothing.
    expect(clientQuery).not.toHaveBeenCalled();

    // `wasRetry: true` is graphql-ws's own "this connection came from a retry",
    // which is what the store counts as a resume.
    act(() => {
      connectionStatusStore.handlers.closed();
      connectionStatusStore.handlers.connected({}, {}, true);
    });

    await waitFor(() => expect(clientQuery).toHaveBeenCalled());
  });

  it("does not fetch the gap on a first connection", async () => {
    const { clientQuery } = setup({
      page: {
        messages: [makeMessage("m1", "2026-06-01T10:00:00.000Z")],
        hasMore: false,
      },
    });

    renderFeed();

    act(() => {
      connectionStatusStore.handlers.connected({}, {}, false);
    });

    await waitFor(() => expect(clientQuery).not.toHaveBeenCalled());
  });
});

describe("useCampaignChatFeed pagination", () => {
  it("pages backward from the oldest message's cursor", async () => {
    setup({
      page: {
        messages: [
          makeMessage("m2", "2026-06-01T10:00:01.000Z"),
          makeMessage("m1", "2026-06-01T10:00:00.000Z"),
        ],
        hasMore: true,
      },
    });

    const { result } = renderFeed();

    act(() => {
      result.current.loadMore();
    });

    await waitFor(() => {
      expect(vi.mocked(useQuery)).toHaveBeenCalledWith(
        expect.objectContaining({
          variables: expect.objectContaining({
            before: "2026-06-01T10:00:00.000Z|m1",
          }),
        }),
      );
    });
  });

  // The server reads past messages it does not return. Paging from the last
  // one *received* re-read a hidden stretch forever; the server's own position
  // gets past it.
  it("pages from the server's nextCursor when it gives one", async () => {
    setup({
      page: {
        messages: [makeMessage("m2", "2026-06-01T10:00:01.000Z")],
        hasMore: true,
        nextCursor: "2026-05-01T00:00:00.000Z|hidden-99",
      },
    });

    const { result } = renderFeed();

    act(() => {
      result.current.loadMore();
    });

    await waitFor(() => {
      expect(vi.mocked(useQuery)).toHaveBeenCalledWith(
        expect.objectContaining({
          variables: expect.objectContaining({
            before: "2026-05-01T00:00:00.000Z|hidden-99",
          }),
        }),
      );
    });
  });

  // A whole page of history the viewer may not read comes back empty but not
  // finished. With nothing on screen there was no cursor to page from at all.
  it("can page on from an empty page that still has more", async () => {
    setup({
      page: {
        messages: [],
        hasMore: true,
        nextCursor: "2026-05-01T00:00:00.000Z|hidden-99",
      },
    });

    const { result } = renderFeed();

    act(() => {
      result.current.loadMore();
    });

    await waitFor(() => {
      expect(vi.mocked(useQuery)).toHaveBeenCalledWith(
        expect.objectContaining({
          variables: expect.objectContaining({
            before: "2026-05-01T00:00:00.000Z|hidden-99",
          }),
        }),
      );
    });
  });

  it("does not page past the end of history", () => {
    setup({
      page: {
        messages: [makeMessage("m1", "2026-06-01T10:00:00.000Z")],
        hasMore: false,
      },
    });

    const { result } = renderFeed();
    const callsBefore = vi.mocked(useQuery).mock.calls.length;

    act(() => {
      result.current.loadMore();
    });

    expect(result.current.hasMore).toBe(false);
    expect(vi.mocked(useQuery).mock.calls.length).toBe(callsBefore);
  });
});

describe("useCampaignChatFeed revisions", () => {
  const at = "2026-06-01T10:00:00.000Z";

  it("replaces a held message with the revision that arrives live", () => {
    setup({
      page: {
        messages: [makeMessage("m1", at, { body: "orignal" })],
        hasMore: false,
      },
      liveRevisions: [
        makeMessage("m1", at, {
          body: "original",
          editedAt: "2026-06-01T10:05:00.000Z",
        }),
      ],
    });

    const { result } = renderFeed();

    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0].body).toBe("original");
    expect(result.current.messages[0].editedAt).toBe(
      "2026-06-01T10:05:00.000Z",
    );
  });

  // A tombstone keeps its cursor, so it holds its place in the feed rather
  // than leaving a hole a paginating client would read as a dropped event.
  it("keeps a retracted message in place", () => {
    setup({
      page: {
        messages: [
          makeMessage("m1", at),
          makeMessage("m2", "2026-06-01T10:00:01.000Z"),
        ],
        hasMore: false,
      },
      liveRevisions: [
        makeMessage("m1", at, {
          body: "",
          deletedAt: "2026-06-01T10:05:00.000Z",
        }),
      ],
    });

    const { result } = renderFeed();

    expect(result.current.messages.map((m) => m.id)).toEqual(["m2", "m1"]);
    expect(result.current.messages[1].deletedAt).toBe(
      "2026-06-01T10:05:00.000Z",
    );
  });

  /**
   * The ordering hazard the revision stamp exists for. A page fetched before a
   * delete can land after the delete event — and a plain last-write-wins merge
   * would put the withdrawn text back on screen.
   */
  it("does not let an unrevised copy overwrite a revision", () => {
    setup({
      page: {
        messages: [makeMessage("m1", at, { body: "the withdrawn text" })],
        hasMore: false,
      },
      liveRevisions: [
        makeMessage("m1", at, {
          body: "",
          deletedAt: "2026-06-01T10:05:00.000Z",
        }),
      ],
      // The same message arriving again on the append channel, still carrying
      // its pre-delete body.
      liveMessages: [makeMessage("m1", at, { body: "the withdrawn text" })],
    });

    const { result } = renderFeed();

    expect(result.current.messages[0].deletedAt).toBe(
      "2026-06-01T10:05:00.000Z",
    );
    expect(result.current.messages[0].body).toBe("");
  });

  it("fetches revisions on reconnect and applies them", async () => {
    const { clientQuery } = setup({
      page: {
        messages: [makeMessage("m1", at, { body: "orignal" })],
        hasMore: false,
      },
      revisionsSince: {
        messages: [
          makeMessage("m1", at, {
            body: "original",
            editedAt: "2026-06-01T10:05:00.000Z",
          }),
        ],
        hasMore: false,
      },
    });

    const { result } = renderFeed();

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await waitFor(() =>
      expect(result.current.messages[0].body).toBe("original"),
    );

    expect(clientQuery).toHaveBeenCalledWith(
      CampaignChatRevisionsSinceDocument,
      { campaignId: "camp-1", since: SYNCED_AT, limit: 50 },
      { requestPolicy: "network-only" },
    );
  });

  // An older page is correct only for the older messages it carries; taking
  // its clock as the cutoff would skip revisions to the newest page made
  // while the socket was down.
  it("keeps the newest page's clock as the revision cutoff after paging back", async () => {
    const { clientQuery } = setup({
      page: {
        messages: [makeMessage("m1", at)],
        hasMore: true,
      },
    });
    const OLDER_PAGE_SYNCED_AT = "2030-01-01T00:00:00.000Z";
    const olderPage = {
      data: {
        campaignChatMessages: {
          messages: [makeMessage("m0", "2026-05-01T10:00:00.000Z")],
          hasMore: false,
          syncedAt: OLDER_PAGE_SYNCED_AT,
        },
      },
      fetching: false,
      stale: false,
    };
    const base = vi.mocked(useQuery).getMockImplementation()!;
    vi.mocked(useQuery).mockImplementation(((args: {
      query: unknown;
      variables?: { before?: string };
    }) =>
      args.query === CampaignChatMessagesDocument && args.variables?.before
        ? [olderPage, vi.fn()]
        : base(args as never)) as never);

    const { result } = renderFeed();

    act(() => {
      result.current.loadMore();
    });
    await waitFor(() =>
      expect(result.current.messages.map((m) => m.id)).toContain("m0"),
    );

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await waitFor(() =>
      expect(clientQuery).toHaveBeenCalledWith(
        CampaignChatRevisionsSinceDocument,
        expect.objectContaining({ since: SYNCED_AT }),
        expect.anything(),
      ),
    );
    expect(clientQuery).not.toHaveBeenCalledWith(
      CampaignChatRevisionsSinceDocument,
      expect.objectContaining({ since: OLDER_PAGE_SYNCED_AT }),
      expect.anything(),
    );
  });

  // Which messages the missed revisions landed on is unknowable from a
  // truncated page, so applying a partial set would leave the feed subtly
  // wrong with no sign of it.
  it("reloads from the top when more revisions than one page were missed", async () => {
    const { reexecutePageQuery } = setup({
      page: {
        messages: [makeMessage("m1", at)],
        hasMore: false,
      },
      revisionsSince: { messages: [], hasMore: true },
    });

    renderFeed();

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await waitFor(() => expect(reexecutePageQuery).toHaveBeenCalled());
  });
});

describe("useCampaignChatFeed revisions for messages not held", () => {
  // A revision to a month-old message — or the catch-up, which returns every
  // revised message in the campaign — used to be inserted as the oldest row on
  // screen. Paging then jumped to it and skipped the history in between.
  it("does not insert a revision for a message the feed does not hold", () => {
    setup({
      page: {
        messages: [makeMessage("m2", "2026-06-01T10:00:01.000Z")],
        hasMore: true,
      },
      liveRevisions: [
        makeMessage("old", "2026-05-01T10:00:00.000Z", {
          deletedAt: "2026-06-01T10:00:05.000Z",
          body: "",
        }),
      ],
    });

    const { result } = renderFeed();

    expect(result.current.messages.map((message) => message.id)).toEqual([
      "m2",
    ]);
  });

  it("pages from the oldest paged message, not from a stray revision", async () => {
    setup({
      page: {
        messages: [makeMessage("m2", "2026-06-01T10:00:01.000Z")],
        hasMore: true,
      },
      liveRevisions: [
        makeMessage("old", "2026-05-01T10:00:00.000Z", {
          editedAt: "2026-06-01T10:00:05.000Z",
        }),
      ],
    });

    const { result } = renderFeed();

    act(() => {
      result.current.loadMore();
    });

    await waitFor(() => {
      expect(vi.mocked(useQuery)).toHaveBeenCalledWith(
        expect.objectContaining({
          variables: expect.objectContaining({
            before: "2026-06-01T10:00:01.000Z|m2",
          }),
        }),
      );
    });
  });
});

describe("useCampaignChatFeed reconnect gap", () => {
  // The first live message after a resubscribe can land before the catch-up
  // runs. Catching up from it skipped everything said while the socket was
  // down; the position held when the socket dropped does not.
  it("catches up from the newest message held when the socket dropped", async () => {
    const { clientQuery, liveResult } = setup({
      page: {
        messages: [makeMessage("m1", "2026-06-01T10:00:00.000Z")],
        hasMore: false,
      },
    });

    const { rerender } = renderFeed();

    act(() => {
      connectionStatusStore.handlers.connected({}, {}, false);
    });
    act(() => {
      connectionStatusStore.handlers.closed();
    });

    (liveResult as { data: ChatMessageRow[] | undefined }).data = [
      makeMessage("m9", "2026-06-01T10:09:00.000Z"),
    ];
    rerender();

    act(() => {
      connectionStatusStore.handlers.connected({}, {}, true);
    });

    await waitFor(() =>
      expect(clientQuery).toHaveBeenCalledWith(
        CampaignChatMessagesSinceDocument,
        expect.objectContaining({ after: "2026-06-01T10:00:00.000Z|m1" }),
        expect.anything(),
      ),
    );
  });

  it("starts from the same place after a catch-up that failed", async () => {
    const { clientQuery, liveResult } = setup({
      page: {
        messages: [makeMessage("m1", "2026-06-01T10:00:00.000Z")],
        hasMore: false,
      },
    });
    const { rerender } = renderFeed();
    act(() => {
      connectionStatusStore.handlers.connected({}, {}, false);
      connectionStatusStore.handlers.closed();
    });

    // The browser is back online before the API is.
    const answer = clientQuery.getMockImplementation()!;
    clientQuery.mockImplementation(() => ({
      toPromise: vi.fn().mockResolvedValue({ error: new Error("down") }),
    }));
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    clientQuery.mockClear();
    clientQuery.mockImplementation(answer);

    (liveResult as { data: ChatMessageRow[] | undefined }).data = [
      makeMessage("m9", "2026-06-01T10:09:00.000Z"),
    ];
    rerender();
    act(() => {
      connectionStatusStore.handlers.connected({}, {}, true);
    });

    await waitFor(() =>
      expect(clientQuery).toHaveBeenCalledWith(
        CampaignChatMessagesSinceDocument,
        expect.objectContaining({ after: "2026-06-01T10:00:00.000Z|m1" }),
        expect.anything(),
      ),
    );
  });
});

/**
 * The badge answers "has anyone said something you have not seen". Your own
 * message arrives on the same stream as everyone else's — the server echoes
 * it back — so the sender has to be filtered out by author rather than
 * assumed absent.
 */
describe("useCampaignChatFeed unread badge", () => {
  const OTHER = "user-2";

  it("counts a message from somebody else", () => {
    setup({
      liveMessages: [
        makeMessage("m1", "2026-06-01T10:00:00.000Z", {
          authorUserId: OTHER,
        }),
      ],
    });

    const { result } = renderFeed("user-1");

    expect(result.current.unread.count).toBe(1);
  });

  it("does not count a message this member sent themselves", () => {
    setup({
      liveMessages: [
        makeMessage("m1", "2026-06-01T10:00:00.000Z", {
          authorUserId: "user-1",
        }),
      ],
    });

    const { result } = renderFeed("user-1");

    expect(result.current.unread.count).toBe(0);
  });

  it("counts only the others out of a mixed burst", () => {
    setup({
      liveMessages: [
        makeMessage("m1", "2026-06-01T10:00:00.000Z", { authorUserId: OTHER }),
        makeMessage("m2", "2026-06-01T10:00:01.000Z", {
          authorUserId: "user-1",
        }),
        makeMessage("m3", "2026-06-01T10:00:02.000Z", { authorUserId: OTHER }),
      ],
    });

    const { result } = renderFeed("user-1");

    expect(result.current.unread.count).toBe(2);
  });

  it("counts everything while this member is still unknown", () => {
    // `me` has not resolved yet. Counting is the status quo, and the server's
    // authoritative count reconciles it at the next mark-read.
    setup({
      liveMessages: [
        makeMessage("m1", "2026-06-01T10:00:00.000Z", {
          authorUserId: "user-1",
        }),
      ],
    });

    const { result } = renderFeed(undefined);

    expect(result.current.unread.count).toBe(1);
  });

  // A live message the server's count already included must not be added on
  // top of it — the event and the count raced, and the count won.
  it("does not count a live message the server count already covered", () => {
    setup({
      unread: {
        count: 1,
        capped: false,
        countedThrough: "2026-06-01T10:00:00.000Z|m1",
      },
      liveMessages: [
        makeMessage("m1", "2026-06-01T10:00:00.000Z", { authorUserId: OTHER }),
        makeMessage("m2", "2026-06-01T10:00:01.000Z", { authorUserId: OTHER }),
      ],
    });

    const { result } = renderFeed("user-1");

    expect(result.current.unread.count).toBe(2);
  });

  it("stops counting a live message once it is retracted", () => {
    setup({
      liveMessages: [
        makeMessage("m1", "2026-06-01T10:00:00.000Z", { authorUserId: OTHER }),
      ],
      liveRevisions: [
        makeMessage("m1", "2026-06-01T10:00:00.000Z", {
          authorUserId: OTHER,
          body: "",
          deletedAt: "2026-06-01T10:00:02.000Z",
        }),
      ],
    });

    const { result } = renderFeed("user-1");

    expect(result.current.unread.count).toBe(0);
  });

  it("caps the server count plus live arrivals at 99", () => {
    setup({
      unread: { count: 98, capped: false, countedThrough: null },
      liveMessages: [
        makeMessage("m1", "2026-06-01T10:00:00.000Z", { authorUserId: OTHER }),
        makeMessage("m2", "2026-06-01T10:00:01.000Z", { authorUserId: OTHER }),
        makeMessage("m3", "2026-06-01T10:00:02.000Z", { authorUserId: OTHER }),
      ],
    });

    const { result } = renderFeed("user-1");

    expect(result.current.unread).toEqual({ count: 99, capped: true });
  });
});

describe("useCampaignChatFeed role change", () => {
  // A demoted Co-Storyteller loses the Storyteller channel's history as well
  // as its future. The reload from the top re-reads that history under the
  // new role, but the live stream still held the lines it delivered under the
  // old one — so those are floored with the rest.
  it("drops live messages received under the old role when the viewer's role changes", async () => {
    const secret = {
      ...makeMessage("m-st", "2026-06-01T10:00:02.000Z"),
      visibility: "STORYTELLER",
    } as ChatMessageRow;
    const party = makeMessage("m1", "2026-06-01T10:00:00.000Z");
    const { reexecutePageQuery } = setup({
      page: { messages: [party], hasMore: false },
      liveMessages: [secret],
    });

    const live = {
      current: {
        seq: 0,
        changes: [],
        viewerId: "viewer-1",
      } as LiveUpdatesValue,
    };
    const { result, rerender } = renderHook(
      () =>
        useCampaignChatFeed({
          campaignId: "camp-1",
          pageSize: 50,
          currentUserId: "viewer-1",
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) =>
          createElement(
            LiveUpdatesContext.Provider,
            { value: live.current },
            children,
          ),
      },
    );
    expect(result.current.messages.map((m) => m.id)).toEqual(["m-st", "m1"]);

    act(() => {
      live.current = {
        seq: 1,
        changes: [
          {
            seq: 1,
            resource: "MEMBER",
            action: "UPDATED",
            id: "viewer-1",
            actorUserId: null,
          },
        ],
        viewerId: "viewer-1",
      };
    });
    rerender();

    await waitFor(() => expect(reexecutePageQuery).toHaveBeenCalled());
    expect(result.current.messages.map((m) => m.id)).not.toContain("m-st");
  });
});

describe("useCampaignChatFeed reload after a demotion", () => {
  // With older pages loaded, the reload resets the cursor and urql answers the
  // first page from its cache first — the page read under the old role, with
  // the Storyteller channel in it. Merged in, that copy put the hidden lines
  // straight back, and the network page could only add to them.
  it("replaces held history with the fresh first page, ignoring the cached copy", async () => {
    const secret = {
      ...makeMessage("m-st", "2026-06-01T10:00:02.000Z"),
      visibility: "STORYTELLER",
    } as ChatMessageRow;
    const party = makeMessage("m1", "2026-06-01T10:00:01.000Z");
    const older = makeMessage("m0", "2026-06-01T10:00:00.000Z");
    const olderSecret = {
      ...makeMessage("m-st-old", "2026-06-01T09:00:00.000Z"),
      visibility: "STORYTELLER",
    } as ChatMessageRow;

    // Sets up the mutation, client and subscription mocks; useQuery is
    // replaced below so the page answers can change between renders.
    setup();

    const page = (messages: ChatMessageRow[], hasMore: boolean) => ({
      data: {
        campaignChatMessages: {
          messages,
          hasMore,
          nextCursor: null,
          syncedAt: SYNCED_AT,
        },
      },
      fetching: false,
      stale: false,
    });
    const oldFirstPage = page([secret, party], true);
    const olderPage = page([older, olderSecret], false);
    const results: { first: unknown } = { first: oldFirstPage };
    const unreadResult = {
      data: {
        unreadChatCount: { count: 0, capped: false, countedThrough: null },
      },
      fetching: false,
      stale: false,
    };
    const reexecutePageQuery = vi.fn();
    vi.mocked(useQuery).mockImplementation(((args: {
      query: unknown;
      variables: { before?: string };
    }) => {
      if (args.query === UnreadChatCountDocument) {
        return [unreadResult, vi.fn()];
      }
      return [
        args.variables.before === undefined ? results.first : olderPage,
        reexecutePageQuery,
      ];
    }) as never);

    const live = {
      current: {
        seq: 0,
        changes: [],
        viewerId: "viewer-1",
      } as LiveUpdatesValue,
    };
    const { result, rerender } = renderHook(
      () =>
        useCampaignChatFeed({
          campaignId: "camp-1",
          pageSize: 50,
          currentUserId: "viewer-1",
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) =>
          createElement(
            LiveUpdatesContext.Provider,
            { value: live.current },
            children,
          ),
      },
    );

    act(() => {
      result.current.loadMore();
    });
    await waitFor(() =>
      expect(result.current.messages.map((m) => m.id)).toEqual([
        "m-st",
        "m1",
        "m0",
        "m-st-old",
      ]),
    );

    // The reload's first answer is urql's cached, pre-demotion first page.
    results.first = {
      ...oldFirstPage,
      data: { ...oldFirstPage.data },
      stale: true,
    };
    act(() => {
      live.current = {
        seq: 1,
        changes: [
          {
            seq: 1,
            resource: "MEMBER",
            action: "UPDATED",
            id: "viewer-1",
            actorUserId: null,
          },
        ],
        viewerId: "viewer-1",
      };
    });
    rerender();
    rerender();

    expect(result.current.messages.map((m) => m.id)).not.toContain("m-st");
    expect(result.current.messages.map((m) => m.id)).not.toContain("m-st-old");

    // Then the network answers, read under the new role.
    results.first = page([party], true);
    rerender();

    await waitFor(() =>
      expect(result.current.messages.map((m) => m.id)).toEqual(["m1"]),
    );
    expect(result.current.hasMore).toBe(true);
  });
});

describe("useCampaignChatFeed reload and retry", () => {
  const pageOf = (messages: ChatMessageRow[], hasMore: boolean) => ({
    data: {
      campaignChatMessages: {
        messages,
        hasMore,
        nextCursor: null,
        syncedAt: SYNCED_AT,
      },
    },
    fetching: false,
    stale: false,
  });
  const newest = makeMessage("m9", "2026-06-01T10:00:09.000Z");
  const oldLive = makeMessage("m2", "2026-06-01T10:00:02.000Z");

  function render(current: { page: unknown }) {
    const { reexecutePageQuery } = setup({ liveMessages: [oldLive] });
    const base = vi.mocked(useQuery).getMockImplementation()!;
    vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) =>
      args.query === UnreadChatCountDocument
        ? base(args as never)
        : [current.page, reexecutePageQuery]) as never);
    return {
      reexecutePageQuery,
      ...renderHook(() =>
        useCampaignChatFeed({ campaignId: "camp-1", pageSize: 50 }),
      ),
    };
  }

  // Left on top of the reloaded page, an old live message hid the gap between
  // itself and the page: paging on from the page skipped nothing visible.
  it("drops live messages the reloaded page does not reach back to", () => {
    const current = { page: pageOf([], false) as unknown };
    const { result, rerender } = render(current);
    expect(result.current.messages.map((m) => m.id)).toEqual(["m2"]);

    act(() => result.current.refetch());
    current.page = pageOf([newest], true);
    rerender();

    expect(result.current.messages.map((m) => m.id)).toEqual(["m9"]);
  });

  it("keeps live messages when the reload fails, and retries it", () => {
    const current = { page: pageOf([], false) as unknown };
    const { result, rerender, reexecutePageQuery } = render(current);

    act(() => result.current.refetch());
    current.page = {
      data: undefined,
      error: new Error("502"),
      fetching: false,
      stale: false,
    };
    rerender();
    expect(result.current.messages.map((m) => m.id)).toEqual(["m2"]);

    reexecutePageQuery.mockClear();
    act(() => result.current.loadMore());
    expect(reexecutePageQuery).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });
});
