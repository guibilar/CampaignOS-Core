import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { useMutation } from "urql";

import { ResetPasswordPage } from "./ResetPasswordPage";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn() };
});

function mockResetPassword(
  result: unknown,
  state: { fetching?: boolean; error?: unknown } = {},
) {
  const resetPassword = vi.fn().mockResolvedValue(result);
  vi.mocked(useMutation).mockReturnValue([
    { fetching: false, stale: false, ...state } as never,
    resetPassword as never,
  ]);
  return resetPassword;
}

function renderPage(token = "good-token") {
  render(
    <MemoryRouter initialEntries={[`/reset-password/${token}`]}>
      <Routes>
        <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ResetPasswordPage", () => {
  it("shows a no-token state rather than a form that can never submit", () => {
    window.sessionStorage.clear();
    mockResetPassword({ data: { resetPassword: true } });
    render(
      <MemoryRouter initialEntries={["/reset-password"]}>
        <Routes>
          <Route path="/reset-password" element={<ResetPasswordPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("heading", { name: "Link no longer valid" }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Request a new one" }),
    ).toHaveAttribute("href", "/forgot-password");
  });

  it("renders the new-password form", () => {
    mockResetPassword({ data: { resetPassword: true } });
    renderPage();

    expect(
      screen.getByRole("heading", { name: "Set a new password" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("New password")).toBeInTheDocument();
    expect(screen.getByLabelText("Confirm password")).toBeInTheDocument();
  });

  it("states and enforces the server's 12-character minimum", () => {
    mockResetPassword({ data: { resetPassword: true } });
    renderPage();

    const password = screen.getByLabelText("New password");
    expect(password).toHaveAttribute("minLength", "12");
    expect(password).toHaveAccessibleDescription("At least 12 characters.");
    expect(screen.getByLabelText("Confirm password")).toHaveAttribute(
      "minLength",
      "12",
    );
  });

  it("rejects mismatched passwords without calling the mutation", async () => {
    const resetPassword = mockResetPassword({
      data: { resetPassword: true },
    });
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText("New password"), "newpassword1");
    await user.type(
      screen.getByLabelText("Confirm password"),
      "different-password",
    );
    await user.click(screen.getByRole("button", { name: "Update password" }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The two passwords don't match.",
    );
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it("submits the token from the route and the new password on match", async () => {
    const resetPassword = mockResetPassword({
      data: { resetPassword: true },
    });
    const user = userEvent.setup();
    renderPage("good-token");

    await user.type(screen.getByLabelText("New password"), "newpassword1");
    await user.type(screen.getByLabelText("Confirm password"), "newpassword1");
    await user.click(screen.getByRole("button", { name: "Update password" }));

    expect(resetPassword).toHaveBeenCalledWith({
      token: "good-token",
      newPassword: "newpassword1",
    });
    expect(
      screen.getByText(/Your password has been updated/),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument();
  });

  it("shows the GraphQL error for an expired or invalid link", async () => {
    mockResetPassword(
      { data: undefined },
      {
        error: {
          graphQLErrors: [{ message: "This reset link is no longer valid." }],
        },
      },
    );
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText("New password"), "newpassword1");
    await user.type(screen.getByLabelText("Confirm password"), "newpassword1");
    await user.click(screen.getByRole("button", { name: "Update password" }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This reset link is no longer valid.",
    );
  });

  it("links back to sign in", () => {
    mockResetPassword({ data: { resetPassword: true } });
    renderPage();

    expect(
      screen.getByRole("link", { name: "Back to sign in" }),
    ).toHaveAttribute("href", "/login");
  });
});
