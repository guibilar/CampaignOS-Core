import { render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { AdminUsersPage } from "./AdminUsersPage";
import {
  AdminAuditLogDocument,
  AdminInvitesDocument,
  AdminUsersDocument,
  BanUserDocument,
  CreateAdminInviteDocument,
  MeDocument,
  DemoteFromSysAdminDocument,
  PromoteToSysAdminDocument,
  RevokeAdminInviteDocument,
  UnbanUserDocument,
} from "../gql/graphql";

type OwnedCampaign = { id: string; name: string; candidates: unknown[] };

const ownedCampaignsQuery = vi.fn(() => ({
  toPromise: () =>
    Promise.resolve({
      data: { adminOwnedCampaigns: [] as OwnedCampaign[] },
    }),
}));

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return {
    ...actual,
    useMutation: vi.fn(),
    useQuery: vi.fn(),
    useClient: () => ({ query: ownedCampaignsQuery }),
  };
});

const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

const CURRENT_USER_ID = "admin-1";

const page1Users = [
  {
    id: CURRENT_USER_ID,
    email: "admin@example.com",
    displayName: "admin",
    role: "SYSADMIN",
    isBanned: false,
    createdAt: "2024-01-03T00:00:00.000Z",
  },
  {
    id: "user-2",
    email: "player@example.com",
    displayName: "player",
    role: "USER",
    isBanned: false,
    createdAt: "2024-01-02T00:00:00.000Z",
  },
];

const page2Users = [
  {
    id: "user-3",
    email: "banned@example.com",
    displayName: "banned",
    role: "USER",
    isBanned: true,
    createdAt: "2024-01-01T00:00:00.000Z",
  },
];

const pendingInvite = {
  id: "invite-1",
  email: "invitee@example.com",
  status: "PENDING",
  isExpired: false,
  createdAt: "2024-01-01T00:00:00.000Z",
};

function setupMocks({
  invites = [pendingInvite],
  auditEntries = [] as unknown[],
  auditLoading = false,
  banUser = vi.fn().mockResolvedValue({ data: { banUser: {} } }),
  unbanUser = vi.fn().mockResolvedValue({ data: { unbanUser: {} } }),
  promote = vi.fn().mockResolvedValue({ data: { promoteToSysAdmin: {} } }),
  demote = vi.fn().mockResolvedValue({ data: { demoteFromSysAdmin: {} } }),
  revokeInvite = vi
    .fn()
    .mockResolvedValue({ data: { revokeAdminInvite: true } }),
  createInvite = vi.fn().mockResolvedValue({ data: { createAdminInvite: {} } }),
} = {}) {
  vi.mocked(useQuery).mockImplementation(((args: {
    query: unknown;
    variables?: { before?: string | null };
  }) => {
    if (args.query === MeDocument) {
      return [
        {
          data: {
            me: {
              id: CURRENT_USER_ID,
              email: "admin@example.com",
              displayName: "admin",
              role: "SYSADMIN",
            },
          },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }

    if (args.query === AdminUsersDocument) {
      const before = args.variables?.before ?? null;
      if (before === page1Users[page1Users.length - 1].createdAt) {
        return [
          {
            data: { adminUsers: { users: page2Users, hasMore: false } },
            fetching: false,
            stale: false,
          },
          vi.fn(),
        ];
      }
      return [
        {
          data: { adminUsers: { users: page1Users, hasMore: true } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }

    if (args.query === AdminInvitesDocument) {
      return [
        { data: { adminInvites: invites }, fetching: false, stale: false },
        vi.fn(),
      ];
    }

    if (args.query === AdminAuditLogDocument && auditLoading) {
      return [{ data: undefined, fetching: true, stale: false }, vi.fn()];
    }

    if (args.query === AdminAuditLogDocument) {
      return [
        {
          data: { adminAuditLog: { entries: auditEntries, hasMore: false } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }

    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === BanUserDocument) {
      return [{ fetching: false, stale: false }, banUser];
    }
    if (document === UnbanUserDocument) {
      return [{ fetching: false, stale: false }, unbanUser];
    }
    if (document === PromoteToSysAdminDocument) {
      return [{ fetching: false, stale: false }, promote];
    }
    if (document === DemoteFromSysAdminDocument) {
      return [{ fetching: false, stale: false }, demote];
    }
    if (document === RevokeAdminInviteDocument) {
      return [{ fetching: false, stale: false }, revokeInvite];
    }
    if (document === CreateAdminInviteDocument) {
      return [{ fetching: false, stale: false }, createInvite];
    }
    throw new Error("Unexpected mutation in test");
  }) as never);

  return { banUser, unbanUser, promote, demote, revokeInvite, createInvite };
}

function renderPage() {
  render(
    <MemoryRouter>
      <AdminUsersPage />
    </MemoryRouter>,
  );
}

describe("AdminUsersPage", () => {
  describe("audit log", () => {
    const entries = [
      {
        id: "audit-1",
        action: "BAN_USER",
        createdAt: "2024-02-01T00:00:00.000Z",
        actor: { id: CURRENT_USER_ID, displayName: "admin" },
        target: { id: "user-2", displayName: "player" },
        targetType: null,
        targetId: null,
      },
    ];

    it("is hidden until the tab is opened", () => {
      setupMocks({ auditEntries: entries });
      renderPage();

      expect(screen.queryByText("BAN_USER")).not.toBeInTheDocument();
    });

    it("shows who did what to whom once opened", async () => {
      setupMocks({ auditEntries: entries });
      const user = userEvent.setup();
      renderPage();

      await user.click(screen.getByRole("button", { name: "Audit log" }));

      expect(screen.getByText("BAN_USER")).toBeInTheDocument();
      expect(screen.getByText(/admin → player/)).toBeInTheDocument();
    });

    it("says so when nothing has been recorded", async () => {
      setupMocks();
      const user = userEvent.setup();
      renderPage();

      await user.click(screen.getByRole("button", { name: "Audit log" }));

      expect(screen.getByText("No recorded actions yet.")).toBeInTheDocument();
    });
  });

  it("says the audit log is loading rather than empty while it loads", async () => {
    setupMocks({ auditLoading: true });
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "Audit log" }));

    expect(screen.getByText("Loading audit log…")).toBeInTheDocument();
    expect(
      screen.queryByText("No recorded actions yet."),
    ).not.toBeInTheDocument();
  });

  it("clears a failed action's error once a later action succeeds", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const demote = vi.fn().mockResolvedValue({
      error: {
        graphQLErrors: [{ message: "Can't demote the last SysAdmin." }],
      },
    });
    setupMocks({ demote });
    const user = userEvent.setup();
    renderPage();

    await user.click(
      screen.getByRole("button", {
        name: "Demote admin@example.com from SysAdmin",
      }),
    );
    expect(
      await screen.findByText("Can't demote the last SysAdmin."),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", {
        name: "Promote player@example.com to SysAdmin",
      }),
    );

    expect(
      screen.queryByText("Can't demote the last SysAdmin."),
    ).not.toBeInTheDocument();
    confirm.mockRestore();
  });

  it("opens one ban confirmation however fast the button is clicked", async () => {
    let resolveLookup: (value: {
      data: { adminOwnedCampaigns: OwnedCampaign[] };
    }) => void = () => {};
    ownedCampaignsQuery.mockImplementationOnce(() => ({
      toPromise: () =>
        new Promise((resolve) => {
          resolveLookup = resolve;
        }),
    }));
    const { banUser } = setupMocks();
    const user = userEvent.setup();
    renderPage();
    const ban = screen.getByRole("button", { name: "Ban player@example.com" });

    await user.click(ban);
    await user.click(ban);
    resolveLookup({ data: { adminOwnedCampaigns: [] } });

    await vi.waitFor(() => expect(banUser).toHaveBeenCalledTimes(1));
    expect(ownedCampaignsQuery).toHaveBeenCalledTimes(1);
  });

  it("renders the user list with role and banned state", () => {
    setupMocks();
    renderPage();

    expect(screen.getByText("admin@example.com")).toBeInTheDocument();
    expect(screen.getByText("player@example.com")).toBeInTheDocument();
    expect(screen.queryByText("Banned")).not.toBeInTheDocument();
  });

  it("disables the ban action for your own row", () => {
    setupMocks();
    renderPage();

    expect(
      screen.getByRole("button", { name: "Ban admin@example.com" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Ban player@example.com" }),
    ).not.toBeDisabled();
  });

  it("offers demote instead of promote for an existing SysAdmin", () => {
    setupMocks();
    renderPage();

    expect(
      screen.queryByRole("button", {
        name: "Promote admin@example.com to SysAdmin",
      }),
    ).not.toBeInTheDocument();
    // Offered on the viewer's own row too — stepping down is how a handoff
    // ends, and the server refuses to demote the last SysAdmin anyway.
    expect(
      screen.getByRole("button", {
        name: "Demote admin@example.com from SysAdmin",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Promote player@example.com to SysAdmin",
      }),
    ).toBeInTheDocument();
  });

  it("bans a user via the ban action", async () => {
    const { banUser } = setupMocks();
    const user = userEvent.setup();
    renderPage();

    await user.click(
      screen.getByRole("button", { name: "Ban player@example.com" }),
    );

    expect(banUser).toHaveBeenCalledWith({ userId: "user-2" });
  });

  it("warns before banning someone who owns campaigns, and holds off if declined", async () => {
    const { banUser } = setupMocks();
    ownedCampaignsQuery.mockReturnValueOnce({
      toPromise: () =>
        Promise.resolve({
          data: {
            adminOwnedCampaigns: [
              { id: "c1", name: "The Haunting", candidates: [] },
            ],
          },
        }),
    });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const user = userEvent.setup();
    renderPage();

    await user.click(
      screen.getByRole("button", { name: "Ban player@example.com" }),
    );

    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining("The Haunting"),
    );
    expect(banUser).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it("does not ban when the ownership check fails, and says so", async () => {
    const { banUser } = setupMocks();
    ownedCampaignsQuery.mockReturnValueOnce({
      toPromise: () =>
        Promise.resolve({ data: undefined, error: new Error("offline") }),
    } as never);
    const user = userEvent.setup();
    renderPage();

    await user.click(
      screen.getByRole("button", { name: "Ban player@example.com" }),
    );

    expect(
      await screen.findByText(/Couldn't check which campaigns/),
    ).toBeInTheDocument();
    expect(banUser).not.toHaveBeenCalled();
  });

  it("marks an expired pending invite as expired", () => {
    setupMocks({ invites: [{ ...pendingInvite, isExpired: true }] });
    renderPage();

    expect(screen.getByText("Expired")).toBeInTheDocument();
  });

  it("asks before demoting yourself, then leaves for the dashboard", async () => {
    const { demote } = setupMocks();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderPage();

    await user.click(
      screen.getByRole("button", {
        name: "Demote admin@example.com from SysAdmin",
      }),
    );

    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining("Remove your own SysAdmin role?"),
    );
    expect(demote).toHaveBeenCalledWith({ userId: CURRENT_USER_ID });
    await vi.waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith("/dashboard"),
    );
    confirm.mockRestore();
  });

  it("does not demote, or leave, when the confirmation is declined", async () => {
    const { demote } = setupMocks();
    navigateMock.mockClear();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const user = userEvent.setup();
    renderPage();

    await user.click(
      screen.getByRole("button", {
        name: "Demote admin@example.com from SysAdmin",
      }),
    );

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(demote).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it("stays on the page when a self-demotion fails", async () => {
    const demote = vi.fn().mockResolvedValue({
      error: {
        graphQLErrors: [{ message: "Can't demote the last SysAdmin." }],
      },
    });
    setupMocks({ demote });
    navigateMock.mockClear();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderPage();

    await user.click(
      screen.getByRole("button", {
        name: "Demote admin@example.com from SysAdmin",
      }),
    );

    expect(
      await screen.findByText("Can't demote the last SysAdmin."),
    ).toBeInTheDocument();
    expect(navigateMock).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it("asks before promoting a user, and promotes once confirmed", async () => {
    const { promote } = setupMocks();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderPage();

    await user.click(
      screen.getByRole("button", {
        name: "Promote player@example.com to SysAdmin",
      }),
    );

    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining("Make player@example.com a SysAdmin?"),
    );
    expect(promote).toHaveBeenCalledWith({ userId: "user-2" });
    confirm.mockRestore();
  });

  it("does not promote when the confirmation is declined", async () => {
    const { promote } = setupMocks();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const user = userEvent.setup();
    renderPage();

    await user.click(
      screen.getByRole("button", {
        name: "Promote player@example.com to SysAdmin",
      }),
    );

    expect(promote).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it("loads the next page and appends to the list", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderPage();

    expect(screen.queryByText("banned@example.com")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Load more" }));

    expect(await screen.findByText("banned@example.com")).toBeInTheDocument();
    expect(screen.getByText("admin@example.com")).toBeInTheDocument();
  });

  it("merges each page once even though urql keeps the old page while the next loads", async () => {
    setupMocks();
    // Model urql's real behaviour: when the variables change, the result keeps
    // the previous data with fetching: true until the new page settles a tick
    // later. The plain mock above answers synchronously and hid the bug.
    const pageFor = (before: string | null) =>
      before === page1Users[page1Users.length - 1].createdAt
        ? { adminUsers: { users: page2Users, hasMore: false } }
        : { adminUsers: { users: page1Users, hasMore: true } };
    const fallback = vi.mocked(useQuery).getMockImplementation()!;
    vi.mocked(useQuery).mockImplementation(((args: {
      query: unknown;
      variables?: { before?: string | null };
    }) => {
      if (args.query !== AdminUsersDocument) {
        return fallback(args as never);
      }
      const before = args.variables?.before ?? null;
      const [delivered, setDelivered] = useState<{
        before: string | null | undefined;
        data: unknown;
      }>({ before: undefined, data: undefined });
      useEffect(() => {
        if (delivered.before === before) return;
        const timer = setTimeout(
          () => setDelivered({ before, data: pageFor(before) }),
          0,
        );
        return () => clearTimeout(timer);
      }, [before, delivered.before]);
      return [
        {
          data: delivered.data,
          fetching: delivered.before !== before,
          stale: false,
        },
        vi.fn(),
      ];
    }) as never);
    const user = userEvent.setup();
    renderPage();

    await screen.findByText("player@example.com");
    await user.click(screen.getByRole("button", { name: "Load more" }));

    expect(await screen.findByText("banned@example.com")).toBeInTheDocument();
    expect(screen.getAllByText("player@example.com")).toHaveLength(1);
  });

  it("re-reads page one fresh after an action taken past 'Load more'", async () => {
    const { banUser } = setupMocks();
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByText("banned@example.com");
    vi.mocked(useQuery).mockClear();

    await user.click(
      screen.getByRole("button", { name: "Ban player@example.com" }),
    );

    expect(banUser).toHaveBeenCalled();
    // The jump back to page one is a new operation; asking the old one for a
    // network-only re-read refetched the page-two cursor instead.
    const pageOneReads = vi
      .mocked(useQuery)
      .mock.calls.map(
        ([args]) =>
          args as {
            query: unknown;
            variables?: { before?: string | null };
            requestPolicy?: string;
          },
      )
      .filter(
        (args) =>
          args.query === AdminUsersDocument &&
          (args.variables?.before ?? null) === null,
      );
    expect(pageOneReads.at(-1)?.requestPolicy).toBe("network-only");

    // The forced read was for page one; the next page goes back to normal.
    vi.mocked(useQuery).mockClear();
    await user.click(screen.getByRole("button", { name: "Load more" }));
    const nextPageRead = vi
      .mocked(useQuery)
      .mock.calls.map(
        ([args]) =>
          args as {
            query: unknown;
            variables?: { before?: string | null };
            requestPolicy?: string;
          },
      )
      .filter(
        (args) =>
          args.query === AdminUsersDocument &&
          (args.variables?.before ?? null) !== null,
      )
      .at(-1);
    expect(nextPageRead?.requestPolicy).toBeUndefined();
  });

  it("shows pending invites with a revoke action", async () => {
    const { revokeInvite } = setupMocks();
    const user = userEvent.setup();
    renderPage();

    expect(screen.getByText("invitee@example.com")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", {
        name: "Revoke invite for invitee@example.com",
      }),
    );

    expect(revokeInvite).toHaveBeenCalledWith({ inviteId: "invite-1" });
  });

  it("navigates back to the dashboard", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "Back to dashboard" }));

    expect(navigateMock).toHaveBeenCalledWith("/dashboard");
  });
});
