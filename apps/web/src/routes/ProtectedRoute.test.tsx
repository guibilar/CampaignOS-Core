import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { CombinedError, useQuery } from "urql";

import { ProtectedRoute } from "./ProtectedRoute";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn() };
});

function renderProtected(initialEntries = ["/dashboard"]) {
  render(
    <MemoryRouter initialEntries={initialEntries}>
      <Routes>
        <Route element={<ProtectedRoute />}>
          <Route path="/dashboard" element={<div>Secret dashboard</div>} />
          <Route path="/campaigns/:id" element={<div>Campaign desktop</div>} />
        </Route>
        <Route path="/login" element={<LocationProbe label="Login page" />} />
      </Routes>
    </MemoryRouter>,
  );
}

function LocationProbe({ label }: { label: string }) {
  const location = useLocation();
  return (
    <div>
      {label}
      <span data-testid="search">{location.search}</span>
    </div>
  );
}

describe("ProtectedRoute", () => {
  it("renders nothing while the me query is in flight", () => {
    vi.mocked(useQuery).mockReturnValue([
      { data: undefined, fetching: true, stale: false } as never,
      vi.fn(),
    ]);

    renderProtected();

    expect(screen.queryByText("Secret dashboard")).not.toBeInTheDocument();
    expect(screen.queryByText("Login page")).not.toBeInTheDocument();
  });

  it("redirects to /login when there is no current user", () => {
    vi.mocked(useQuery).mockReturnValue([
      { data: { me: null }, fetching: false, stale: false } as never,
      vi.fn(),
    ]);

    renderProtected();

    expect(screen.getByText("Login page")).toBeInTheDocument();
  });

  it("preserves the attempted path as ?next= on the /login redirect", () => {
    vi.mocked(useQuery).mockReturnValue([
      { data: { me: null }, fetching: false, stale: false } as never,
      vi.fn(),
    ]);

    renderProtected(["/campaigns/camp-1"]);

    expect(screen.getByText("Login page")).toBeInTheDocument();
    expect(screen.getByTestId("search")).toHaveTextContent(
      `?next=${encodeURIComponent("/campaigns/camp-1")}`,
    );
  });

  it("renders the protected content when there is a current user", () => {
    vi.mocked(useQuery).mockReturnValue([
      {
        data: { me: { id: "1", email: "a@b.com" } },
        fetching: false,
        stale: false,
      } as never,
      vi.fn(),
    ]);

    renderProtected();

    expect(screen.getByText("Secret dashboard")).toBeInTheDocument();
  });

  // An outage is not a sign-out: redirecting on any error sent signed-in
  // readers to a login form whenever the API restarted.
  it("shows a retry state, not the login page, when the me query fails", async () => {
    const reexecute = vi.fn();
    vi.mocked(useQuery).mockReturnValue([
      {
        data: undefined,
        fetching: false,
        stale: false,
        error: new CombinedError({ networkError: new Error("offline") }),
      } as never,
      reexecute,
    ]);

    renderProtected();

    expect(screen.queryByText("Login page")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't reach CampaignOS.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reexecute).toHaveBeenCalledWith({ requestPolicy: "network-only" });
  });

  it("still redirects on an explicit UNAUTHENTICATED error", () => {
    vi.mocked(useQuery).mockReturnValue([
      {
        data: undefined,
        fetching: false,
        stale: false,
        error: new CombinedError({
          graphQLErrors: [
            { message: "Sign in", extensions: { code: "UNAUTHENTICATED" } },
          ],
        }),
      } as never,
      vi.fn(),
    ]);

    renderProtected();

    expect(screen.getByText("Login page")).toBeInTheDocument();
  });
});
