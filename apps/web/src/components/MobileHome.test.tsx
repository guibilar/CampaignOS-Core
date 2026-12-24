import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

import { MobileHome } from "./MobileHome";
import { useDesktopWindows } from "../lib/DesktopWindowsContext";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";
import { EntitiesDocument } from "../gql/graphql";
import type { CampaignRole } from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn(), useMutation: vi.fn() };
});

vi.mock("../lib/DesktopWindowsContext", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/DesktopWindowsContext")>();
  return { ...actual, useDesktopWindows: vi.fn() };
});

const ENTITIES = [
  { id: "e1", name: "Wren Ashgrave", type: "PC", category: "CHARACTER" },
  { id: "e2", name: "House Marek", type: "FACTION", category: "ORGANIZATION" },
];

const LAYOUT = {
  sessions: { x: 0, y: 0, width: 300, height: 200, hidden: false, z: 2 },
  timeline: { x: 0, y: 0, width: 300, height: 200, hidden: true, z: 1 },
};

vi.mocked(useMutation).mockImplementation((() => [
  { fetching: false, stale: false },
  vi.fn(),
]) as never);

function mockEntities(entities = ENTITIES) {
  vi.mocked(useQuery).mockImplementation(((args: { query: unknown }) => {
    if (args.query === EntitiesDocument) {
      return [{ data: { entities }, fetching: false, stale: false }, vi.fn()];
    }
    return [{ data: undefined, fetching: false, stale: false }, vi.fn()];
  }) as never);
}

function renderHome({
  role = "OWNER" as CampaignRole | undefined,
  windows = {},
} = {}) {
  vi.mocked(useDesktopWindows).mockReturnValue(
    createDesktopWindowsStub({ layout: LAYOUT, ...windows }),
  );
  render(
    <MemoryRouter>
      <MobileHome
        campaignId="camp-1"
        campaignName="The Ashen Compact"
        role={role}
        userDisplayName="me@example.com"
      />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  navigateMock.mockClear();
  mockEntities();
});

describe("MobileHome", () => {
  it("shows the campaign name and the app grid", () => {
    renderHome({ role: "PLAYER" });

    expect(
      screen.getByRole("heading", { name: "The Ashen Compact" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sessions" }),
    ).toBeInTheDocument();
    // Members is Storyteller-tier only, per the window catalog.
    expect(
      screen.queryByRole("button", { name: "Members" }),
    ).not.toBeInTheDocument();
  });

  it("opens a window from the app grid", async () => {
    const user = userEvent.setup();
    const toggle = vi.fn();
    renderHome({ windows: { toggle } });

    await user.click(screen.getByRole("button", { name: "Timeline" }));

    expect(toggle).toHaveBeenCalledWith("timeline");
  });

  it("filters apps and entities as you type", async () => {
    const user = userEvent.setup();
    renderHome();

    await user.type(
      screen.getByRole("searchbox", { name: "Search apps and entities" }),
      "marek",
    );

    expect(
      screen.getByRole("button", { name: /House Marek/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Sessions" }),
    ).not.toBeInTheDocument();
  });

  it("offers the create actions to writers only", () => {
    renderHome({ role: "PLAYER" });

    expect(
      screen.queryByRole("button", { name: "New Entity" }),
    ).not.toBeInTheDocument();
  });

  it("navigates to the dashboard", async () => {
    const user = userEvent.setup();
    renderHome();

    await user.click(screen.getByRole("button", { name: "Dashboard" }));

    expect(navigateMock).toHaveBeenCalledWith("/dashboard");
  });

  it("groups entities by type and collapses a group", async () => {
    const user = userEvent.setup();
    renderHome();

    const label = screen.getByRole("button", { name: /FACTION · 1/ });
    expect(label).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "House Marek" }),
    ).toBeInTheDocument();

    await user.click(label);

    expect(
      screen.queryByRole("button", { name: "House Marek" }),
    ).not.toBeInTheDocument();
  });

  it("shows an error and stays signed in when the logout fails", async () => {
    const logout = vi.fn().mockRejectedValue(new Error("network"));
    vi.mocked(useMutation).mockImplementation((() => [
      { fetching: false, stale: false },
      logout,
    ]) as never);
    const user = userEvent.setup();
    renderHome();

    await user.click(screen.getByRole("button", { name: "Log out" }));

    expect(logout).toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't sign out. Try again.",
    );

    vi.mocked(useMutation).mockImplementation((() => [
      { fetching: false, stale: false },
      vi.fn(),
    ]) as never);
  });
});
