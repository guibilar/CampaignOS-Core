import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { useMutation } from "urql";

import { ForgotPasswordPage } from "./ForgotPasswordPage";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn() };
});

function mockRequestReset(result: unknown, state: { fetching?: boolean } = {}) {
  const requestReset = vi.fn().mockResolvedValue(result);
  vi.mocked(useMutation).mockReturnValue([
    { fetching: false, stale: false, ...state } as never,
    requestReset as never,
  ]);
  return requestReset;
}

function renderPage() {
  render(
    <MemoryRouter>
      <ForgotPasswordPage />
    </MemoryRouter>,
  );
}

describe("ForgotPasswordPage", () => {
  it("renders the request form", () => {
    mockRequestReset({ data: { requestPasswordReset: true } });
    renderPage();

    expect(
      screen.getByRole("heading", { name: "Reset your password" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
  });

  it("submits the email and shows the same notice regardless of whether the account exists", async () => {
    const requestReset = mockRequestReset({
      data: { requestPasswordReset: true },
    });
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText("Email"), "user@example.com");
    await user.click(screen.getByRole("button", { name: "Send reset link" }));

    expect(requestReset).toHaveBeenCalledWith({ email: "user@example.com" });
    expect(
      screen.getByText(/we.ve sent a link to reset your password/),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Email")).not.toBeInTheDocument();
  });

  it("shows the same notice even for an email with no matching account", async () => {
    mockRequestReset({ data: { requestPasswordReset: true } });
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText("Email"), "nobody@example.com");
    await user.click(screen.getByRole("button", { name: "Send reset link" }));

    expect(
      screen.getByText(/we.ve sent a link to reset your password/),
    ).toBeInTheDocument();
  });

  it("says so when the request is rate limited, using the server's retry-after", async () => {
    mockRequestReset({
      data: null,
      error: {
        graphQLErrors: [
          {
            message: "Too many attempts.",
            extensions: { code: "TOO_MANY_REQUESTS", retryAfterMs: 240_000 },
          },
        ],
      },
    });
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText("Email"), "user@example.com");
    await user.click(screen.getByRole("button", { name: "Send reset link" }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Too many requests — try again in 4 minutes.",
    );
    expect(
      screen.queryByText(/we.ve sent a link to reset your password/),
    ).not.toBeInTheDocument();
    // The form stays up so the user can retry later.
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
  });

  it("falls back to 'a few minutes' when the rate limit carries no retry-after", async () => {
    mockRequestReset({
      data: null,
      error: {
        graphQLErrors: [
          {
            message: "Too many attempts.",
            extensions: { code: "TOO_MANY_REQUESTS" },
          },
        ],
      },
    });
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText("Email"), "user@example.com");
    await user.click(screen.getByRole("button", { name: "Send reset link" }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Too many requests — try again in a few minutes.",
    );
  });

  it("keeps the enumeration-safe notice for any other failure", async () => {
    mockRequestReset({
      data: null,
      error: { graphQLErrors: [], networkError: new Error("Failed to fetch") },
    });
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText("Email"), "user@example.com");
    await user.click(screen.getByRole("button", { name: "Send reset link" }));

    expect(
      screen.getByText(/we.ve sent a link to reset your password/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("links back to sign in", () => {
    mockRequestReset({ data: { requestPasswordReset: true } });
    renderPage();

    expect(
      screen.getByRole("link", { name: "Back to sign in" }),
    ).toHaveAttribute("href", "/login");
  });
});
