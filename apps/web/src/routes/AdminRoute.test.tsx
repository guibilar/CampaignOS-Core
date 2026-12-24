import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { useQuery } from "urql";

import { AdminRoute } from "./AdminRoute";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useQuery: vi.fn() };
});

function renderAdmin(initialEntries = ["/admin/users"]) {
  render(
    <MemoryRouter initialEntries={initialEntries}>
      <Routes>
        <Route element={<AdminRoute />}>
          <Route path="/admin/users" element={<div>Admin users</div>} />
        </Route>
        <Route path="/login" element={<LocationProbe label="Login page" />} />
        <Route path="/dashboard" element={<div>Dashboard</div>} />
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

describe("AdminRoute", () => {
  it("renders nothing while the me query is in flight", () => {
    vi.mocked(useQuery).mockReturnValue([
      { data: undefined, fetching: true, stale: false } as never,
      vi.fn(),
    ]);

    renderAdmin();

    expect(screen.queryByText("Admin users")).not.toBeInTheDocument();
    expect(screen.queryByText("Login page")).not.toBeInTheDocument();
  });

  it("redirects to /login when there is no current user", () => {
    vi.mocked(useQuery).mockReturnValue([
      { data: { me: null }, fetching: false, stale: false } as never,
      vi.fn(),
    ]);

    renderAdmin();

    expect(screen.getByText("Login page")).toBeInTheDocument();
  });

  it("redirects to /dashboard when the current user is not a SysAdmin", () => {
    vi.mocked(useQuery).mockReturnValue([
      {
        data: { me: { id: "1", email: "a@b.com", role: "USER" } },
        fetching: false,
        stale: false,
      } as never,
      vi.fn(),
    ]);

    renderAdmin();

    expect(screen.getByText("Dashboard")).toBeInTheDocument();
  });

  it("renders the admin content for a SysAdmin", () => {
    vi.mocked(useQuery).mockReturnValue([
      {
        data: { me: { id: "1", email: "a@b.com", role: "SYSADMIN" } },
        fetching: false,
        stale: false,
      } as never,
      vi.fn(),
    ]);

    renderAdmin();

    expect(screen.getByText("Admin users")).toBeInTheDocument();
  });
});
