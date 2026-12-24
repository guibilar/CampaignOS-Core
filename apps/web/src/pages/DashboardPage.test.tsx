import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { DashboardPage } from "./DashboardPage";
import {
  ArchiveCampaignDocument,
  CampaignsDocument,
  CreateCampaignDocument,
  CopyCampaignAsScenarioDocument,
  CreateCampaignFromScenarioDocument,
  CreateScenarioDocument,
  LogoutDocument,
  MeDocument,
  MyScenariosDocument,
  UpdateCampaignDocument,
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

const CURRENT_USER_ID = "user-1";

type MockCampaign = {
  id: string;
  name: string;
  description: string | null;
  archivedAt: string | null;
  lastSessionAt: string | null;
  systemId?: string | null;
  theme: {
    campaignId: string;
    presetKey: string;
    backgroundImage: string | null;
  } | null;
  members: { userId: string; role: string }[];
};

const campaigns: MockCampaign[] = [
  {
    id: "c1",
    name: "Owned Campaign",
    description: "A campaign I own",
    archivedAt: null,
    lastSessionAt: "2026-06-01T00:00:00.000Z",
    theme: null,
    members: [{ userId: CURRENT_USER_ID, role: "OWNER" }],
  },
  {
    id: "c2",
    name: "Joined Campaign",
    description: null,
    archivedAt: null,
    lastSessionAt: null,
    theme: {
      campaignId: "c2",
      presetKey: "forest",
      backgroundImage: null,
    },
    members: [
      { userId: CURRENT_USER_ID, role: "PLAYER" },
      { userId: "other-user", role: "OWNER" },
    ],
  },
];

function setupMocks({
  logout = vi.fn(),
  reexecuteCampaigns = vi.fn(),
  updateCampaign = vi
    .fn()
    .mockResolvedValue({ data: { updateCampaign: { id: "c1" } } }),
  archiveCampaign = vi
    .fn()
    .mockResolvedValue({ data: { archiveCampaign: true } }),
  campaignList = campaigns,
}: {
  logout?: ReturnType<typeof vi.fn>;
  reexecuteCampaigns?: ReturnType<typeof vi.fn>;
  updateCampaign?: ReturnType<typeof vi.fn>;
  archiveCampaign?: ReturnType<typeof vi.fn>;
  campaignList?: MockCampaign[];
} = {}) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === MeDocument) {
      return [
        {
          data: { me: { id: CURRENT_USER_ID, email: "me@example.com" } },
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }

    if (args.query === CampaignsDocument) {
      return [
        { data: { campaigns: campaignList }, fetching: false, stale: false },
        reexecuteCampaigns,
      ];
    }

    if (args.query === MyScenariosDocument) {
      return [
        { data: { myScenarios: [] }, fetching: false, stale: false },
        vi.fn(),
      ];
    }

    throw new Error("Unexpected query in test");
  }) as never);

  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === LogoutDocument) {
      return [{ fetching: false, stale: false }, logout];
    }

    if (document === CreateCampaignDocument) {
      return [{ fetching: false, stale: false }, vi.fn()];
    }

    if (document === UpdateCampaignDocument) {
      return [{ fetching: false, stale: false }, updateCampaign];
    }

    if (document === ArchiveCampaignDocument) {
      return [{ fetching: false, stale: false }, archiveCampaign];
    }

    if (
      document === CreateScenarioDocument ||
      document === CreateCampaignFromScenarioDocument ||
      document === CopyCampaignAsScenarioDocument
    ) {
      return [{ fetching: false, stale: false }, vi.fn()];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  return { logout, reexecuteCampaigns, updateCampaign, archiveCampaign };
}

function renderDashboard() {
  render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
}

describe("DashboardPage", () => {
  beforeEach(() => {
    navigateMock.mockClear();
  });

  it("says why the reader landed here when a campaign desktop sent them home", () => {
    setupMocks();
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: "/dashboard",
            state: { notice: "You were removed from this campaign." },
          },
        ]}
      >
        <DashboardPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "You were removed from this campaign.",
    );
    screen.getByRole("button", { name: "Dismiss" }).click();
    expect(navigateMock).toHaveBeenCalledWith("/dashboard", {
      replace: true,
      state: null,
    });
  });

  it("shows no notice on an ordinary visit", () => {
    setupMocks();
    renderDashboard();
    expect(
      screen.queryByText(/removed from this campaign/),
    ).not.toBeInTheDocument();
  });

  it("renders a card per campaign with member count, role, and last played", () => {
    setupMocks();
    renderDashboard();

    expect(
      screen.getByRole("heading", { name: "Owned Campaign" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Owner")).toBeInTheDocument();
    expect(screen.getByText(/1 member.*Last played/)).toBeInTheDocument();

    expect(
      screen.getByRole("heading", { name: "Joined Campaign" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Player")).toBeInTheDocument();
    expect(screen.getByText(/2 members.*No sessions yet/)).toBeInTheDocument();
  });

  it("resolves the card accent for plugin themes, not just built-in presets", () => {
    setupMocks({
      campaignList: [
        {
          ...campaigns[0],
          // A plugin theme only applies in its own system's campaign.
          systemId: "lanternfall",
          theme: {
            campaignId: "c1",
            presetKey: "lantern-dusk",
            backgroundImage: null,
          },
        },
        campaigns[1],
      ],
    });
    renderDashboard();

    const pluginCard = screen
      .getByRole("heading", { name: "Owned Campaign" })
      .closest("li");
    const builtInCard = screen
      .getByRole("heading", { name: "Joined Campaign" })
      .closest("li");

    // A plugin theme key used to miss the built-ins-only lookup and leave
    // --card-accent unset, silently falling back to the global accent.
    expect(pluginCard?.style.getPropertyValue("--card-accent")).toBe("#B8902E");
    expect(builtInCard?.style.getPropertyValue("--card-accent")).not.toBe("");
  });

  it("filters campaigns by name via the search box", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderDashboard();

    await user.type(
      screen.getByRole("searchbox", { name: "Search campaigns" }),
      "Joined",
    );

    expect(
      screen.queryByRole("heading", { name: "Owned Campaign" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Joined Campaign" }),
    ).toBeInTheDocument();
  });

  it("sorts campaigns by member count", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderDashboard();

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Sort campaigns" }),
      "members",
    );

    const headings = screen.getAllByRole("heading", { level: 2 });
    expect(headings.map((heading) => heading.textContent)).toEqual([
      "Joined Campaign",
      "Owned Campaign",
    ]);
  });

  it("shows an enabled Manage button only on owner-owned cards", () => {
    setupMocks();
    renderDashboard();

    const manageButtons = screen.getAllByRole("button", { name: "Manage" });
    expect(manageButtons).toHaveLength(1);
    expect(manageButtons[0]).toBeEnabled();
  });

  it("opens the manage-campaign modal prefilled with the campaign's data", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderDashboard();

    await user.click(screen.getByRole("button", { name: "Manage" }));

    const heading = screen.getByRole("heading", { name: "Manage campaign" });
    expect(heading).toBeInTheDocument();
    const dialog = within(heading.closest("dialog") as HTMLElement);
    expect(dialog.getByLabelText("Name")).toHaveValue("Owned Campaign");
  });

  it("closes the manage-campaign modal and refetches after saving", async () => {
    const { updateCampaign, reexecuteCampaigns } = setupMocks();
    const user = userEvent.setup();
    renderDashboard();

    await user.click(screen.getByRole("button", { name: "Manage" }));
    // An untouched form saves nothing at all, so edit something first.
    const manage = within(
      screen
        .getByRole("heading", { name: "Manage campaign" })
        .closest("dialog") as HTMLElement,
    );
    await user.type(manage.getByLabelText("Name"), "!");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateCampaign).toHaveBeenCalled();
    expect(reexecuteCampaigns).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
    expect(
      screen.queryByRole("heading", { name: "Manage campaign" }),
    ).not.toBeInTheDocument();
  });

  it("closes the manage-campaign modal and refetches after archiving", async () => {
    const { archiveCampaign, reexecuteCampaigns } = setupMocks();
    const user = userEvent.setup();
    renderDashboard();

    await user.click(screen.getByRole("button", { name: "Manage" }));
    await user.click(screen.getByRole("button", { name: "Archive campaign" }));
    await user.click(screen.getByRole("button", { name: "Confirm archive" }));

    expect(archiveCampaign).toHaveBeenCalledWith({ id: "c1" });
    expect(reexecuteCampaigns).toHaveBeenCalledWith({
      requestPolicy: "network-only",
    });
    expect(
      screen.queryByRole("heading", { name: "Manage campaign" }),
    ).not.toBeInTheDocument();
  });

  it("logs out, clears campaignos: storage, and hard-navigates to /login", async () => {
    // jsdom's location.assign is a non-configurable stub that throws; swap the
    // whole location for a plain object carrying a mock assign.
    const realLocation = window.location;
    const assignMock = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...realLocation, assign: assignMock },
    });
    localStorage.setItem("campaignos:desktop:c1", "{}");
    localStorage.setItem("keep-me", "1");
    const { logout } = setupMocks();
    const user = userEvent.setup();
    renderDashboard();

    await user.click(screen.getByRole("button", { name: "Log out" }));

    expect(logout).toHaveBeenCalled();
    // A full-page load (not an in-SPA navigate) is what recreates the urql
    // singleton with an empty cache, closing the cross-user data leak.
    expect(assignMock).toHaveBeenCalledWith("/login");
    expect(navigateMock).not.toHaveBeenCalledWith("/login");
    expect(localStorage.getItem("campaignos:desktop:c1")).toBeNull();
    expect(localStorage.getItem("keep-me")).toBe("1");

    Object.defineProperty(window, "location", {
      configurable: true,
      value: realLocation,
    });
  });

  it("keeps the session's local state and shows an error when the logout fails", async () => {
    const realLocation = window.location;
    const assignMock = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...realLocation, assign: assignMock },
    });
    localStorage.setItem("campaignos:desktop:c1", "{}");
    setupMocks({
      logout: vi
        .fn()
        .mockResolvedValue({ error: new Error("[Network] Failed to fetch") }),
    });
    const user = userEvent.setup();
    renderDashboard();

    await user.click(screen.getByRole("button", { name: "Log out" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't sign out. Try again.",
    );
    expect(assignMock).not.toHaveBeenCalled();
    expect(localStorage.getItem("campaignos:desktop:c1")).toBe("{}");

    Object.defineProperty(window, "location", {
      configurable: true,
      value: realLocation,
    });
  });

  it("navigates to the campaign desktop when Enter campaign is clicked", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderDashboard();

    const enterButtons = screen.getAllByRole("button", {
      name: "Enter",
    });
    expect(enterButtons).toHaveLength(2);

    const ownedCard = screen
      .getByRole("heading", { name: "Owned Campaign" })
      .closest("li") as HTMLElement;
    await user.click(within(ownedCard).getByRole("button", { name: "Enter" }));

    expect(navigateMock).toHaveBeenCalledWith("/campaigns/c1");
  });

  it("opens the create-campaign dialog", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderDashboard();

    const dialog = screen
      .getByText("New campaign", {
        selector: "h2",
      })
      .closest("dialog") as HTMLDialogElement | null;
    expect(dialog).not.toHaveAttribute("open");

    await user.click(screen.getByRole("button", { name: "New campaign" }));

    expect(dialog).toHaveAttribute("open");
  });
});
