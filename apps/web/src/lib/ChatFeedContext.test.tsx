import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useClient, useMutation, useQuery, useSubscription } from "urql";

import {
  ChatFeedContext,
  useChatFeed,
  useChatFeedState,
} from "./ChatFeedContext";
import {
  CampaignChatMessagesDocument,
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

function setupUrql() {
  const pageResult = {
    data: {
      campaignChatMessages: {
        messages: [
          {
            id: "m1",
            authorUserId: "u1",
            author: { userId: "u1", user: { id: "u1", displayName: "gm" } },
            body: "hello",
            visibility: "PARTY",
            recipients: [],
            createdAt: "2026-06-01T10:00:00.000Z",
            cursor: "2026-06-01T10:00:00.000Z|m1",
          },
        ],
        hasMore: false,
      },
    },
    fetching: false,
    stale: false,
  };
  const liveResult = { data: undefined, fetching: false, stale: false };
  // Built once outside the closure: the hook resets its locally-counted
  // unread whenever this result's identity changes.
  const unreadResult = {
    data: { unreadChatCount: { count: 0, capped: false } },
    fetching: false,
    stale: false,
  };

  vi.mocked(useMutation).mockImplementation((() => [
    { fetching: false, stale: false },
    vi.fn(),
  ]) as never);
  vi.mocked(useClient).mockReturnValue({
    query: vi.fn().mockReturnValue({
      toPromise: vi.fn().mockResolvedValue({ data: undefined }),
    }),
  } as never);
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === CampaignChatMessagesDocument) {
      return [pageResult, vi.fn()];
    }
    if (args.query === UnreadChatCountDocument) {
      return [unreadResult, vi.fn()];
    }
    throw new Error("Unexpected query in test");
  }) as never);
  vi.mocked(useSubscription).mockImplementation((() => [
    liveResult,
    vi.fn(),
  ]) as never);
}

function Consumer() {
  const feed = useChatFeed();
  return <span data-testid="count">{feed.messages.length}</span>;
}

// Stands in for CampaignDesktopPage, which owns the feed and provides it.
function Desk({
  enabled = true,
  children,
}: {
  enabled?: boolean;
  children: React.ReactNode;
}) {
  const feed = useChatFeedState({ campaignId: "camp-1", enabled });
  return (
    <ChatFeedContext.Provider value={feed}>{children}</ChatFeedContext.Provider>
  );
}

describe("chat feed context", () => {
  it("exposes the feed to a consumer", () => {
    setupUrql();
    render(
      <Desk>
        <Consumer />
      </Desk>,
    );

    expect(screen.getByTestId("count")).toHaveTextContent("1");
  });

  /**
   * The whole reason the feed moved out of ChatWindow: DesktopBoard unmounts a
   * minimized window's content, so a window-owned subscription went deaf the
   * moment someone rolled it down to the taskbar. Unmounting the consumer here
   * stands in for that, and the subscription has to stay live and unpaused.
   */
  it("keeps the subscription live after its consumer unmounts", () => {
    setupUrql();
    const { rerender } = render(
      <Desk>
        <Consumer />
      </Desk>,
    );

    expect(screen.queryByTestId("count")).toBeInTheDocument();
    vi.mocked(useSubscription).mockClear();

    rerender(
      <Desk>
        <span>window closed</span>
      </Desk>,
    );

    expect(screen.queryByTestId("count")).not.toBeInTheDocument();
    expect(vi.mocked(useSubscription)).toHaveBeenCalledWith(
      expect.objectContaining({ pause: false }),
      expect.any(Function),
    );
  });

  // The Owner can turn the Chat window off campaign-wide; the feed should then
  // cost nothing rather than hold a stream open for a feature nobody is using.
  it("pauses the query and subscription when chat is disabled", () => {
    setupUrql();
    render(
      <Desk enabled={false}>
        <Consumer />
      </Desk>,
    );

    expect(vi.mocked(useQuery)).toHaveBeenCalledWith(
      expect.objectContaining({ pause: true }),
    );
    expect(vi.mocked(useSubscription)).toHaveBeenCalledWith(
      expect.objectContaining({ pause: true }),
      expect.any(Function),
    );
  });

  it("throws when used outside the provider", () => {
    // React logs the error boundary trace; silence it for this one case.
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => render(<Consumer />)).toThrow(
      "useChatFeed must be used within a ChatFeedContext.Provider",
    );

    spy.mockRestore();
  });
});
