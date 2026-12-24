import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation } from "urql";

import { ConfirmEmailPage } from "./ConfirmEmailPage";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn() };
});

const STORAGE_KEY = "campaignos:linkToken:confirmEmail";

function mockConfirm(...results: unknown[]) {
  const confirm = vi.fn();
  for (const result of results) {
    confirm.mockResolvedValueOnce(result);
  }
  vi.mocked(useMutation).mockReturnValue([
    { fetching: false, stale: false } as never,
    confirm as never,
  ]);
  return confirm;
}

function renderPage() {
  render(
    <MemoryRouter initialEntries={["/confirm-email"]}>
      <Routes>
        <Route path="/confirm-email" element={<ConfirmEmailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ConfirmEmailPage", () => {
  beforeEach(() => {
    sessionStorage.clear();
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ token: "the-token", storedAt: Date.now() }),
    );
  });

  it("says the link is spent when there is no token, instead of confirming forever", () => {
    sessionStorage.clear();
    const confirm = mockConfirm();
    renderPage();

    expect(
      screen.getByRole("heading", { name: "Link no longer valid" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /Confirming your email/ }),
    ).not.toBeInTheDocument();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("clears the token when the server rejects the link", async () => {
    mockConfirm({
      error: {
        message: "This confirmation link is no longer valid.",
        graphQLErrors: [
          {
            message: "This confirmation link is no longer valid.",
            extensions: { code: "BAD_USER_INPUT" },
          },
        ],
      },
    });
    renderPage();

    expect(
      await screen.findByRole("heading", { name: "Link no longer valid" }),
    ).toBeInTheDocument();
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("keeps the token and offers a retry on a transient failure", async () => {
    const confirm = mockConfirm(
      {
        error: {
          message: "Too many requests",
          graphQLErrors: [
            {
              message: "Too many requests",
              extensions: { code: "TOO_MANY_REQUESTS" },
            },
          ],
        },
      },
      { data: { confirmEmailChange: true } },
    );
    const user = userEvent.setup();
    renderPage();

    expect(
      await screen.findByRole("heading", { name: "Couldn’t confirm yet" }),
    ).toBeInTheDocument();
    expect(sessionStorage.getItem(STORAGE_KEY)).toContain('"the-token"');

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("heading", { name: "Email confirmed" }),
    ).toBeInTheDocument();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(confirm).toHaveBeenLastCalledWith({ token: "the-token" });
  });

  // The first attempt may have confirmed with only its response lost; the
  // retry then finds the single-use link spent. That is not "invalid" to the
  // person who just confirmed.
  it("says the link was already used when a retry finds it spent", async () => {
    const confirm = mockConfirm(
      {
        error: {
          message: "[Network] Failed to fetch",
          graphQLErrors: [],
        },
      },
      {
        error: {
          message: "This confirmation link is no longer valid.",
          graphQLErrors: [
            {
              message: "This confirmation link is no longer valid.",
              extensions: { code: "BAD_USER_INPUT" },
            },
          ],
        },
      },
    );
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole("heading", { name: "Couldn’t confirm yet" });
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByText(
        "This link was already used — if you just confirmed, sign in with your new email.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("This confirmation link is no longer valid."),
    ).not.toBeInTheDocument();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});
