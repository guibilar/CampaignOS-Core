import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { MembersWindow } from "./MembersWindow";
import { WindowChromeContext } from "../lib/WindowChromeContext";
import {
  CampaignDocument,
  CampaignInvitesDocument,
  CreateCampaignInviteDocument,
  MeDocument,
  LeaveCampaignDocument,
  RemoveCampaignMemberDocument,
  RevokeCampaignInviteDocument,
  TransferCampaignOwnershipDocument,
  UpdateCampaignMemberRoleDocument,
  UserByCampaignOsNumberDocument,
} from "../gql/graphql";
import { failRefresh } from "../lib/failQueryStub";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return {
    ...actual,
    useParams: () => ({ id: "camp-1" }),
    useNavigate: () => navigateMock,
  };
});

const CURRENT_USER_ID = "user-1";
const INVITEE_CAMPAIGN_OS_NUMBER = "012345678";
const INVITEE = {
  id: "user-3",
  displayName: "newplayer",
  avatarUrl: null,
};

const ownerMembers = [
  {
    userId: CURRENT_USER_ID,
    role: "OWNER",
    user: { id: CURRENT_USER_ID, displayName: "owner" },
  },
  {
    userId: "user-2",
    role: "PLAYER",
    user: { id: "user-2", displayName: "player" },
  },
];

const pendingInvite = {
  id: "invite-1",
  invitedUser: { id: "user-4", displayName: "invitee", avatarUrl: null },
  role: "STORYTELLER",
  status: "PENDING",
  isExpired: false,
  createdAt: "2024-01-01T00:00:00.000Z",
};

function setupMocks({
  members = ownerMembers,
  invites = [pendingInvite],
  lookupUser = INVITEE as typeof INVITEE | null,
  createInvite = vi
    .fn()
    .mockResolvedValue({ data: { createCampaignInvite: {} } }),
  removeMember = vi
    .fn()
    .mockResolvedValue({ data: { removeCampaignMember: true } }),
  leaveCampaign = vi.fn().mockResolvedValue({ data: { leaveCampaign: true } }),
  updateRole = vi
    .fn()
    .mockResolvedValue({ data: { updateCampaignMemberRole: {} } }),
  revokeInvite = vi
    .fn()
    .mockResolvedValue({ data: { revokeCampaignInvite: true } }),
  transferOwnership = vi
    .fn()
    .mockResolvedValue({ data: { transferCampaignOwnership: {} } }),
  reexecuteCampaign = vi.fn(),
  reexecuteInvites = vi.fn(),
} = {}) {
  vi.mocked(useQuery).mockImplementation(((args: {
    query: unknown;
    variables?: { campaignOsNumber?: string };
    pause?: boolean;
  }) => {
    if (args.query === MeDocument) {
      return [
        {
          data: { me: { id: CURRENT_USER_ID, email: "owner" } },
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
        reexecuteCampaign,
      ];
    }

    if (args.query === CampaignInvitesDocument) {
      return [
        {
          data: { campaignInvites: invites },
          fetching: false,
          stale: false,
        },
        reexecuteInvites,
      ];
    }

    if (args.query === UserByCampaignOsNumberDocument) {
      const matched =
        !args.pause &&
        args.variables?.campaignOsNumber === INVITEE_CAMPAIGN_OS_NUMBER
          ? lookupUser
          : null;
      return [
        {
          data: { userByCampaignOsNumber: matched },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }

    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === CreateCampaignInviteDocument) {
      return [{ fetching: false, stale: false }, createInvite];
    }
    if (document === RemoveCampaignMemberDocument) {
      return [{ fetching: false, stale: false }, removeMember];
    }
    if (document === LeaveCampaignDocument) {
      return [{ fetching: false, stale: false }, leaveCampaign];
    }
    if (document === UpdateCampaignMemberRoleDocument) {
      return [{ fetching: false, stale: false }, updateRole];
    }
    if (document === RevokeCampaignInviteDocument) {
      return [{ fetching: false, stale: false }, revokeInvite];
    }
    if (document === TransferCampaignOwnershipDocument) {
      return [{ fetching: false, stale: false }, transferOwnership];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  return {
    transferOwnership,
    createInvite,
    removeMember,
    leaveCampaign,
    updateRole,
    revokeInvite,
    reexecuteCampaign,
    reexecuteInvites,
  };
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
        <MembersWindow />
      </MemoryRouter>
    </WindowChromeContext.Provider>,
  );
  return chromeApi;
}

describe("MembersWindow", () => {
  it("lists members with their email and role", () => {
    setupMocks();
    renderWindow();

    expect(screen.getByText("owner")).toBeInTheDocument();
    expect(screen.getByText("player")).toBeInTheDocument();
  });

  it("shows role selects, remove buttons, and an invite trigger for an Owner", () => {
    setupMocks();
    renderWindow();

    expect(screen.getByLabelText("Role for player")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Remove / })).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "Invite player" }),
    ).toBeInTheDocument();
    // The dialog itself stays closed until the trigger is used.
    const dialog = screen
      .getByText("Invite player", { selector: "h2" })
      .closest("dialog") as HTMLDialogElement | null;
    expect(dialog).not.toHaveAttribute("open");
  });

  it("hands the campaign to another member after confirming", async () => {
    const { transferOwnership } = setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", { name: "Make player the owner" }),
    );
    expect(transferOwnership).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", {
        name: "Confirm making player the owner",
      }),
    );

    expect(transferOwnership).toHaveBeenCalledWith({
      campaignId: "camp-1",
      userId: expect.any(String),
    });
  });

  it("marks an expired pending invite as expired", () => {
    setupMocks({ invites: [{ ...pendingInvite, isExpired: true }] });
    renderWindow();

    expect(screen.getByText("Expired")).toBeInTheDocument();
  });

  it("does not show a Remove button for the owner's own row", () => {
    setupMocks();
    renderWindow();

    const ownerRow = screen.getByText("owner").closest("li");
    expect(ownerRow).not.toBeNull();
    expect(
      within(ownerRow as HTMLElement).queryByRole("button", {
        name: /^Remove /,
      }),
    ).not.toBeInTheDocument();
  });

  it("hides all controls for a Storyteller (read-only)", () => {
    const members = [
      {
        userId: CURRENT_USER_ID,
        role: "STORYTELLER",
        user: { id: CURRENT_USER_ID, displayName: "storyteller" },
      },
      ownerMembers[1],
    ];
    setupMocks({ members });
    renderWindow();

    const membersList = screen.getByRole("list");
    expect(within(membersList).getByText("Storyteller")).toBeInTheDocument();
    expect(within(membersList).getByText("Player")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Remove / }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Invite player" }),
    ).not.toBeInTheDocument();
    // Pending invites are only surfaced to an Owner.
    expect(screen.queryByText("Pending invites")).not.toBeInTheDocument();
  });

  describe("leaving a campaign", () => {
    // The viewer is the PLAYER here; someone else owns the campaign.
    const asPlayer = [
      {
        userId: "user-2",
        role: "OWNER",
        user: { id: "user-2", displayName: "owner" },
      },
      {
        userId: CURRENT_USER_ID,
        role: "PLAYER",
        user: { id: CURRENT_USER_ID, displayName: "player" },
      },
    ];

    it("lets a non-owner leave after confirming", async () => {
      const { leaveCampaign } = setupMocks({ members: asPlayer });
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Leave campaign" }));
      await user.click(screen.getByRole("button", { name: "Leave campaign" }));

      expect(leaveCampaign).toHaveBeenCalledWith({ campaignId: "camp-1" });
    });

    // Same navigation the LEFT access-ended signal makes: a replace (so the
    // two together leave one dashboard entry) carrying the same notice.
    it("replaces the campaign with the dashboard after leaving", async () => {
      navigateMock.mockClear();
      setupMocks({ members: asPlayer });
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Leave campaign" }));
      await user.click(screen.getByRole("button", { name: "Leave campaign" }));

      await waitFor(() =>
        expect(navigateMock).toHaveBeenCalledWith("/dashboard", {
          replace: true,
          state: { notice: "You left this campaign." },
        }),
      );
    });

    it("steps off the mobile Back guard before replacing", async () => {
      navigateMock.mockClear();
      window.history.pushState({ campaignosMobileBackGuard: true }, "");
      const back = vi
        .spyOn(window.history, "back")
        .mockImplementation(() => {});
      setupMocks({ members: asPlayer });
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Leave campaign" }));
      await user.click(screen.getByRole("button", { name: "Leave campaign" }));

      await waitFor(() => expect(back).toHaveBeenCalledTimes(1));
      expect(navigateMock).not.toHaveBeenCalled();
      // The pop landing on the campaign's own entry.
      window.history.replaceState({}, "");
      window.dispatchEvent(new PopStateEvent("popstate", { state: {} }));
      expect(navigateMock).toHaveBeenCalledWith("/dashboard", {
        replace: true,
        state: { notice: "You left this campaign." },
      });
      back.mockRestore();
    });

    it("asks for confirmation before leaving", async () => {
      const { leaveCampaign } = setupMocks({ members: asPlayer });
      const user = userEvent.setup();
      renderWindow();

      await user.click(screen.getByRole("button", { name: "Leave campaign" }));
      await user.click(screen.getByRole("button", { name: "Cancel" }));

      expect(leaveCampaign).not.toHaveBeenCalled();
    });

    // The server refuses this anyway (a campaign must always have an
    // owner); not offering it keeps the UI from promising otherwise.
    it("does not offer it to the owner", () => {
      setupMocks();
      renderWindow();

      expect(
        screen.queryByRole("button", { name: "Leave campaign" }),
      ).not.toBeInTheDocument();
    });
  });

  it("asks before removing a member, and does nothing on cancel", async () => {
    const { removeMember } = setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("button", { name: /^Remove / }));

    expect(removeMember).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Cancel removal" }));

    expect(removeMember).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: /^Remove / }),
    ).toBeInTheDocument();
  });

  it("removes a member once confirmed, and refetches", async () => {
    const { removeMember, reexecuteCampaign } = setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("button", { name: /^Remove / }));
    await user.click(
      screen.getByRole("button", { name: /^Confirm removal of / }),
    );

    expect(removeMember).toHaveBeenCalledWith({
      campaignId: "camp-1",
      userId: "user-2",
    });
    expect(reexecuteCampaign).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("offers no role change the single-owner rule would refuse", () => {
    setupMocks();
    renderWindow();

    // The owner's own row is a label, not a select: demoting the only owner
    // is always refused.
    expect(screen.queryByLabelText("Role for owner")).not.toBeInTheDocument();
    // And nobody else can be made a second owner.
    expect(
      within(screen.getByLabelText("Role for player")).queryByRole("option", {
        name: "Owner",
      }),
    ).not.toBeInTheDocument();
  });

  it("changes a member's role and refetches", async () => {
    const { updateRole, reexecuteCampaign } = setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.selectOptions(
      screen.getByLabelText("Role for player"),
      "STORYTELLER",
    );

    expect(updateRole).toHaveBeenCalledWith({
      input: { campaignId: "camp-1", userId: "user-2", role: "STORYTELLER" },
    });
    expect(reexecuteCampaign).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("invites a player by CampaignOS number and refetches invites", async () => {
    const { createInvite, reexecuteInvites } = setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("button", { name: "Invite player" }));
    await user.type(
      screen.getByLabelText("CampaignOS number"),
      INVITEE_CAMPAIGN_OS_NUMBER,
    );
    await waitFor(() =>
      expect(screen.getByText(/Inviting newplayer/)).toBeInTheDocument(),
    );
    await user.selectOptions(screen.getByLabelText("Role"), "STORYTELLER");
    await user.click(screen.getByRole("button", { name: "Send invite" }));

    expect(createInvite).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        campaignOsNumber: INVITEE_CAMPAIGN_OS_NUMBER,
        role: "STORYTELLER",
      },
    });
    expect(reexecuteInvites).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("does not let an unmatched number be submitted", async () => {
    const { createInvite } = setupMocks({ lookupUser: null });
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("button", { name: "Invite player" }));
    await user.type(screen.getByLabelText("CampaignOS number"), "999999999");
    await waitFor(() =>
      expect(
        screen.getByText("No account found with that number."),
      ).toBeInTheDocument(),
    );

    expect(screen.getByRole("button", { name: "Send invite" })).toBeDisabled();
    expect(createInvite).not.toHaveBeenCalled();
  });

  it("does not offer OWNER as an invite role", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.click(screen.getByRole("button", { name: "Invite player" }));

    const options = within(screen.getByLabelText("Role")).getAllByRole(
      "option",
    );
    expect(options.map((option) => option.textContent)).not.toContain("Owner");
  });

  it("lists pending invites with the invitee's displayName, role, and a revoke action", () => {
    setupMocks();
    renderWindow();

    expect(screen.getByText("Pending invites")).toBeInTheDocument();
    expect(screen.getByText("invitee")).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Revoke invite for invitee",
      }),
    ).toBeInTheDocument();
  });

  it("does not show the Pending invites section when there are none", () => {
    setupMocks({ invites: [] });
    renderWindow();

    expect(screen.queryByText("Pending invites")).not.toBeInTheDocument();
  });

  it("filters out non-pending invites from the list", () => {
    setupMocks({
      invites: [
        pendingInvite,
        {
          ...pendingInvite,
          id: "invite-2",
          invitedUser: {
            id: "user-5",
            displayName: "accepted-invitee",
            avatarUrl: null,
          },
          status: "ACCEPTED",
        },
      ],
    });
    renderWindow();

    expect(screen.getByText("invitee")).toBeInTheDocument();
    expect(screen.queryByText("accepted-invitee")).not.toBeInTheDocument();
  });

  it("revokes an invite and refetches", async () => {
    const { revokeInvite, reexecuteInvites } = setupMocks();
    const user = userEvent.setup();
    renderWindow();

    await user.click(
      screen.getByRole("button", {
        name: "Revoke invite for invitee",
      }),
    );

    expect(revokeInvite).toHaveBeenCalledWith({
      campaignId: "camp-1",
      inviteId: "invite-1",
    });
    expect(reexecuteInvites).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("reports its loading state and a network-only refresh to the window chrome", () => {
    const { reexecuteCampaign } = setupMocks();
    const chromeApi = renderWindow();

    expect(chromeApi.setLoading).toHaveBeenCalledWith(false);
    const registered = chromeApi.setOnRefresh.mock.calls.at(-1)?.[0]() as
      (() => void) | undefined;
    registered?.();

    expect(reexecuteCampaign).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
  });

  it("stays up, and offers a retry, when only a refresh failed", async () => {
    setupMocks();
    const reexecute = failRefresh(CampaignDocument);
    renderWindow();

    expect(screen.getByText("player")).toBeInTheDocument();
    expect(
      screen.getByText(/couldn't refresh the members/i),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: "network-only" });
  });
});
