import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { resolveLinkToken } from "../lib/linkToken";
import { failQuery } from "../lib/failQueryStub";
import { AcceptInvitePage } from "./AcceptInvitePage";
import {
  AcceptCampaignInviteDocument,
  CampaignInviteByTokenDocument,
  LogoutDocument,
  MeDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

const navigateMock = vi.fn();

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

const TOKEN = "token-1";
const INVITEE_ID = "user-1";
const INVITE_PREVIEW = {
  campaignName: "The Ash Company War",
  invitedUserId: INVITEE_ID,
  invitedUserDisplayName: "invitee",
  invitedUserAvatarUrl: null,
  role: "PLAYER",
};

function setupMocks({
  me = null as { id: string; displayName: string } | null,
  invite = INVITE_PREVIEW as typeof INVITE_PREVIEW | null,
  acceptInvite = vi.fn().mockResolvedValue({
    data: { acceptCampaignInvite: { campaignId: "camp-1" } },
  }),
  acceptError = undefined as unknown,
  logout = vi.fn().mockResolvedValue({ data: { logout: true } }),
  inviteError = undefined as unknown,
  reexecuteInvite = vi.fn(),
} = {}) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MeDocument) {
      return [{ data: { me }, fetching: false, stale: false }, vi.fn()];
    }
    if (args.query === CampaignInviteByTokenDocument) {
      return [
        {
          data: inviteError ? undefined : { campaignInviteByToken: invite },
          error: inviteError,
          fetching: false,
          stale: false,
        },
        reexecuteInvite,
      ];
    }
    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === AcceptCampaignInviteDocument) {
      return [
        { fetching: false, stale: false, error: acceptError },
        acceptInvite,
      ];
    }
    if (document === LogoutDocument) {
      return [{ fetching: false, stale: false }, logout];
    }
    throw new Error("Unexpected mutation in test");
  }) as never);

  return { acceptInvite, logout, reexecuteInvite };
}

function renderPage() {
  render(
    <MemoryRouter initialEntries={[`/invites/${TOKEN}`]}>
      <Routes>
        <Route path="/invites/:token" element={<AcceptInvitePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("AcceptInvitePage", () => {
  beforeEach(() => {
    navigateMock.mockClear();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("offers a retry instead of 'no longer valid' when the lookup itself failed", async () => {
    const { reexecuteInvite } = setupMocks({
      inviteError: { message: "[Network] Failed to fetch" },
    });
    renderPage();

    expect(
      screen.queryByRole("heading", { name: "Invite no longer valid" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Couldn’t load this invite" }),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reexecuteInvite).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("offers a retry, not a sign-in, when it couldn't tell who is signed in", async () => {
    setupMocks();
    const reexecuteMe = failQuery(MeDocument);
    renderPage();

    expect(
      screen.queryByRole("button", { name: "Sign in" }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reexecuteMe).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("reads a token from the fragment, drops it from the URL, and remembers it for the sign-in detour", () => {
    setupMocks();
    window.history.replaceState(null, "", `/invites#${TOKEN}`);
    render(
      <MemoryRouter initialEntries={["/invites"]}>
        <Routes>
          <Route path="/invites" element={<AcceptInvitePage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(useQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        query: CampaignInviteByTokenDocument,
        variables: { token: TOKEN },
      }),
    );
    expect(window.location.hash).toBe("");
    expect(resolveLinkToken("invite", undefined)).toBe(TOKEN);
  });

  it("keeps an old path-style link's token across the sign-in detour", () => {
    setupMocks();
    window.history.replaceState(null, "", `/invites/${TOKEN}`);
    const { unmount } = render(
      <MemoryRouter initialEntries={[`/invites/${TOKEN}`]}>
        <Routes>
          <Route path="/invites/:token" element={<AcceptInvitePage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(window.location.pathname).toBe("/invites");
    unmount();
    vi.mocked(useQuery).mockClear();

    // Back from sign-in at `/invites`, with no token in the URL.
    render(
      <MemoryRouter initialEntries={["/invites"]}>
        <Routes>
          <Route path="/invites" element={<AcceptInvitePage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(useQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        query: CampaignInviteByTokenDocument,
        variables: { token: TOKEN },
      }),
    );
  });

  it("shows an invalid/expired message when the token doesn't resolve", () => {
    setupMocks({ invite: null });
    renderPage();

    expect(
      screen.getByRole("heading", { name: "Invite no longer valid" }),
    ).toBeInTheDocument();
  });

  it("shows a sign-in CTA with the invite preview when logged out", async () => {
    setupMocks({ me: null });
    const user = userEvent.setup();
    renderPage();

    expect(screen.getByText(/The Ash Company War/)).toBeInTheDocument();
    expect(screen.getAllByText(/invitee/).length).toBeGreaterThan(0);
    expect(
      screen.queryByRole("button", { name: "Create an account" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(navigateMock).toHaveBeenCalledWith(
      `/login?next=${encodeURIComponent("/invites")}`,
    );
  });

  it("shows a mismatch message and a log-out action for a different signed-in account", async () => {
    // jsdom's location.assign is a non-configurable stub that throws; swap the
    // whole location for a plain object carrying a mock assign.
    const realLocation = window.location;
    const assignMock = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...realLocation, assign: assignMock },
    });
    const { logout } = setupMocks({
      me: { id: "user-2", displayName: "someone-else" },
    });
    const user = userEvent.setup();
    renderPage();

    expect(screen.getByRole("alert")).toHaveTextContent("someone-else");

    await user.click(screen.getByRole("button", { name: "Log out" }));

    expect(logout).toHaveBeenCalled();
    // Logout hard-navigates (full reload → fresh urql cache) preserving the
    // invite as the post-login destination.
    expect(assignMock).toHaveBeenCalledWith(
      `/login?next=${encodeURIComponent("/invites")}`,
    );

    Object.defineProperty(window, "location", {
      configurable: true,
      value: realLocation,
    });
  });

  it("stays put and shows an error when logging out of the other account fails", async () => {
    const realLocation = window.location;
    const assignMock = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...realLocation, assign: assignMock },
    });
    setupMocks({
      me: { id: "user-2", displayName: "someone-else" },
      logout: vi.fn().mockRejectedValue(new Error("network")),
    });
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "Log out" }));

    expect(
      await screen.findByText("Couldn't sign out. Try again."),
    ).toBeInTheDocument();
    expect(assignMock).not.toHaveBeenCalled();

    Object.defineProperty(window, "location", {
      configurable: true,
      value: realLocation,
    });
  });

  it("accepts the invite and navigates to the campaign for the matching signed-in account", async () => {
    const { acceptInvite } = setupMocks({
      me: { id: INVITEE_ID, displayName: "invitee" },
    });
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "Accept invite" }));

    expect(acceptInvite).toHaveBeenCalledWith({ token: TOKEN });
    expect(navigateMock).toHaveBeenCalledWith("/campaigns/camp-1");
  });

  it("shows the GraphQL error and does not navigate when accept fails", async () => {
    setupMocks({
      me: { id: INVITEE_ID, displayName: "invitee" },
      acceptInvite: vi.fn().mockResolvedValue({ data: undefined }),
      acceptError: {
        graphQLErrors: [{ message: "This invite is no longer valid." }],
      },
    });
    renderPage();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This invite is no longer valid.",
    );
    expect(navigateMock).not.toHaveBeenCalled();
  });
});
