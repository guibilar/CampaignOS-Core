import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { RegisterPage } from "./RegisterPage";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

// Registering leaves through a full page load, not an in-SPA navigate, so a
// browser that has had another account signed in cannot carry their urql
// cache into the new session — see lib/logout.ts and LoginPage.test.tsx for
// why window.location has to be swapped wholesale to observe it.
const realLocation = window.location;
const assignMock = vi.fn();

function mockRegister(
  result: unknown,
  state: { fetching?: boolean; error?: unknown } = {},
) {
  const register = vi.fn().mockResolvedValue(result);
  vi.mocked(useMutation).mockReturnValue([
    { fetching: false, stale: false, ...state } as never,
    register as never,
  ]);
  return register;
}

function mockInviteQuery(
  data: unknown,
  state: { fetching?: boolean; error?: unknown } = {},
) {
  vi.mocked(useQuery).mockReturnValue([
    { data, fetching: false, stale: false, ...state } as never,
    vi.fn(),
  ]);
}

function renderRegister(initialEntries: string[]) {
  render(
    <MemoryRouter initialEntries={initialEntries}>
      <Routes>
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/register/:token" element={<RegisterPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("RegisterPage", () => {
  beforeEach(() => {
    assignMock.mockClear();
    localStorage.clear();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...realLocation, assign: assignMock },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: realLocation,
    });
  });

  describe("no token (bare /register)", () => {
    it("shows the invite-only notice and no form", () => {
      mockRegister({ data: undefined });
      mockInviteQuery(undefined);
      renderRegister(["/register"]);

      expect(
        screen.getByRole("heading", { name: "Registration is invite-only" }),
      ).toBeInTheDocument();
      expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
    });
  });

  describe("invalid or expired token", () => {
    it("shows the invalid-invite notice", () => {
      mockRegister({ data: undefined });
      mockInviteQuery({ adminInviteByToken: null });
      renderRegister(["/register/bad-token"]);

      expect(
        screen.getByRole("heading", { name: "Invite no longer valid" }),
      ).toBeInTheDocument();
      expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
    });

    // A rate limit or a dropped connection says nothing about the invite;
    // calling it invalid would send someone with a good link away.
    it("offers a retry, not 'invalid', when the lookup itself fails", () => {
      mockRegister({ data: undefined });
      mockInviteQuery(undefined, {
        error: { message: "Too many requests", graphQLErrors: [] },
      });
      renderRegister(["/register/good-token"]);

      expect(
        screen.getByRole("heading", { name: "Couldn’t load this invite" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("heading", { name: "Invite no longer valid" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Try again" }),
      ).toBeInTheDocument();
    });
  });

  describe("valid token", () => {
    function mockValidInvite() {
      mockInviteQuery({ adminInviteByToken: { email: "invitee@b.com" } });
    }

    it("renders the registration form with the invite's email prefilled and read-only", () => {
      mockRegister({ data: undefined });
      mockValidInvite();
      renderRegister(["/register/good-token"]);

      expect(
        screen.getByRole("heading", { name: "Create your account" }),
      ).toBeInTheDocument();
      const emailInput = screen.getByLabelText("Email") as HTMLInputElement;
      expect(emailInput.value).toBe("invitee@b.com");
      expect(emailInput).toHaveAttribute("readonly");
      expect(screen.getByLabelText("Password")).toBeInTheDocument();
    });

    it("states and enforces the server's 12-character minimum", () => {
      mockRegister({ data: undefined });
      mockValidInvite();
      renderRegister(["/register/good-token"]);

      const password = screen.getByLabelText("Password");
      expect(password).toHaveAttribute("minLength", "12");
      expect(password).toHaveAccessibleDescription("At least 12 characters.");
    });

    it("submits the invite's email, the typed password, and the token, then navigates to /dashboard", async () => {
      const register = mockRegister({
        data: { registerUser: { user: { id: "1", email: "invitee@b.com" } } },
      });
      mockValidInvite();
      const user = userEvent.setup();
      renderRegister(["/register/good-token"]);

      await user.type(screen.getByLabelText("Password"), "secret123");
      await user.click(screen.getByRole("button", { name: "Create account" }));

      expect(register).toHaveBeenCalledWith({
        input: {
          email: "invitee@b.com",
          password: "secret123",
          inviteToken: "good-token",
        },
      });
      expect(assignMock).toHaveBeenCalledWith("/dashboard");
    });

    it("navigates to a safe ?next= path on success instead of /dashboard", async () => {
      mockRegister({
        data: { registerUser: { user: { id: "1", email: "invitee@b.com" } } },
      });
      mockValidInvite();
      const user = userEvent.setup();
      renderRegister(["/register/good-token?next=%2Finvites%2Ftoken-1"]);

      await user.type(screen.getByLabelText("Password"), "secret123");
      await user.click(screen.getByRole("button", { name: "Create account" }));

      expect(assignMock).toHaveBeenCalledWith("/invites/token-1");
    });

    it("ignores an unsafe ?next= and falls back to /dashboard", async () => {
      mockRegister({
        data: { registerUser: { user: { id: "1", email: "invitee@b.com" } } },
      });
      mockValidInvite();
      const user = userEvent.setup();
      renderRegister(["/register/good-token?next=https%3A%2F%2Fevil.com"]);

      await user.type(screen.getByLabelText("Password"), "secret123");
      await user.click(screen.getByRole("button", { name: "Create account" }));

      expect(assignMock).toHaveBeenCalledWith("/dashboard");
    });

    it("threads a safe ?next= through the Sign in cross-link", () => {
      mockRegister({ data: undefined });
      mockValidInvite();
      renderRegister(["/register/good-token?next=%2Finvites%2Ftoken-1"]);

      expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
        "href",
        `/login?next=${encodeURIComponent("/invites/token-1")}`,
      );
    });

    it("shows the GraphQL error and does not navigate on failure", async () => {
      mockRegister(
        { data: undefined },
        {
          error: {
            graphQLErrors: [
              { message: "Password must be at least 6 characters long." },
            ],
          },
        },
      );
      mockValidInvite();
      renderRegister(["/register/good-token"]);

      expect(screen.getByRole("alert")).toHaveTextContent(
        "Password must be at least 6 characters long.",
      );
      expect(assignMock).not.toHaveBeenCalled();
    });
  });
});
