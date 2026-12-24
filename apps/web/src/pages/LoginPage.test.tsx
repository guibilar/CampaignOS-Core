import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation } from "urql";

import { resolveLinkToken } from "../lib/linkToken";
import { LoginPage } from "./LoginPage";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn() };
});

// Signing in leaves through a full page load rather than an in-SPA navigate,
// so the tab cannot carry a previous user's urql cache into the new session
// (see lib/logout.ts). That makes window.location.assign — not useNavigate —
// the thing these tests watch.
//
// jsdom's assign is a non-configurable, unimplemented stub that throws and
// can't be spied on directly, so the whole `location` is swapped for a plain
// object carrying a mock, exactly as lib/logout.test.ts does.
const realLocation = window.location;
const assignMock = vi.fn();

function mockLogin(
  result: unknown,
  state: { fetching?: boolean; error?: unknown } = {},
) {
  const login = vi.fn().mockResolvedValue(result);
  vi.mocked(useMutation).mockReturnValue([
    { fetching: false, stale: false, ...state } as never,
    login as never,
  ]);
  return login;
}

describe("LoginPage", () => {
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

  it("renders the login form", () => {
    mockLogin({ data: undefined });
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("heading", { name: "Welcome back" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
  });

  it("submits credentials and navigates to /dashboard on success", async () => {
    const login = mockLogin({
      data: { login: { user: { id: "1", email: "a@b.com" } } },
    });
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText("Email"), "a@b.com");
    await user.type(screen.getByLabelText("Password"), "secret123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(login).toHaveBeenCalledWith({
      input: { email: "a@b.com", password: "secret123" },
    });
    expect(assignMock).toHaveBeenCalledWith("/dashboard");
  });

  // The reason sign-in is a full page load at all: whatever is left in this
  // tab belongs to whoever was signed in before, and a cache-first query on
  // the far side would serve it to the person who just signed in.
  it("clears the previous user's app storage before leaving for the dashboard", async () => {
    localStorage.setItem("campaignos:recents:camp-1", '["ent-1"]');
    localStorage.setItem("some-other-app:token", "keep-me");
    mockLogin({ data: { login: { user: { id: "2", email: "b@b.com" } } } });
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText("Email"), "b@b.com");
    await user.type(screen.getByLabelText("Password"), "secret123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(localStorage.getItem("campaignos:recents:camp-1")).toBeNull();
    expect(localStorage.getItem("some-other-app:token")).toBe("keep-me");
    expect(assignMock).toHaveBeenCalledWith("/dashboard");
  });

  it("navigates to a safe ?next= path on success instead of /dashboard", async () => {
    const login = mockLogin({
      data: { login: { user: { id: "1", email: "a@b.com" } } },
    });
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/login?next=%2Finvites%2Ftoken-1"]}>
        <LoginPage />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText("Email"), "a@b.com");
    await user.type(screen.getByLabelText("Password"), "secret123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(login).toHaveBeenCalledWith({
      input: { email: "a@b.com", password: "secret123" },
    });
    expect(assignMock).toHaveBeenCalledWith("/invites/token-1");
  });

  // The invite detour end to end, with neither half mocked: the invite page
  // remembers the fragment token (resolveLinkToken), the visitor signs in, the
  // real resetAndNavigate sweeps the tab's storage, and the invite page on the
  // far side must still find the token. It used to be swept with everything
  // else, leaving the invitee on "This invite link is incomplete".
  it("keeps a remembered invite token through the sign-in reset", async () => {
    sessionStorage.clear();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        ...realLocation,
        pathname: "/invites",
        search: "",
        hash: "#invite-tok",
        assign: assignMock,
      },
    });
    expect(resolveLinkToken("invite", undefined)).toBe("invite-tok");
    sessionStorage.setItem("campaignos:linkToken:reset", "stale-reset");
    // The fragment has been dropped from the address bar by now.
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...realLocation, hash: "", assign: assignMock },
    });

    mockLogin({ data: { login: { user: { id: "1", email: "a@b.com" } } } });
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/login?next=%2Finvites"]}>
        <LoginPage />
      </MemoryRouter>,
    );
    await user.type(screen.getByLabelText("Email"), "a@b.com");
    await user.type(screen.getByLabelText("Password"), "secret123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(assignMock).toHaveBeenCalledWith("/invites");
    expect(resolveLinkToken("invite", undefined)).toBe("invite-tok");
    expect(resolveLinkToken("reset", undefined)).toBeNull();
  });

  it("ignores an unsafe ?next= and falls back to /dashboard", async () => {
    mockLogin({
      data: { login: { user: { id: "1", email: "a@b.com" } } },
    });
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/login?next=https%3A%2F%2Fevil.com"]}>
        <LoginPage />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText("Email"), "a@b.com");
    await user.type(screen.getByLabelText("Password"), "secret123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(assignMock).toHaveBeenCalledWith("/dashboard");
  });

  it("threads a safe ?next= through the Create one cross-link", () => {
    mockLogin({ data: undefined });
    render(
      <MemoryRouter initialEntries={["/login?next=%2Finvites%2Ftoken-1"]}>
        <LoginPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole("link", { name: "Create one" })).toHaveAttribute(
      "href",
      `/register?next=${encodeURIComponent("/invites/token-1")}`,
    );
  });

  it("links to /forgot-password", () => {
    mockLogin({ data: undefined });
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("link", { name: "Forgot password?" }),
    ).toHaveAttribute("href", "/forgot-password");
  });

  it("shows the GraphQL error and does not navigate on failure", async () => {
    mockLogin(
      { data: undefined },
      {
        error: {
          graphQLErrors: [{ message: "Invalid email or password." }],
        },
      },
    );
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Invalid email or password.",
    );
    expect(assignMock).not.toHaveBeenCalled();
  });
});
