import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { useMutation } from "urql";

import { clearLinkToken, resolveLinkToken } from "../lib/linkToken";
import { ResetPasswordPage } from "./ResetPasswordPage";

vi.mock("urql", async (importOriginal) => ({
  ...(await importOriginal<typeof import("urql")>()),
  useMutation: vi.fn(),
}));

afterEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

it("uses a newer link opened in the same tab, and takes it out of the address bar", async () => {
  const user = userEvent.setup();
  const reset = vi.fn().mockResolvedValue({ data: { resetPassword: true } });
  vi.mocked(useMutation).mockReturnValue([
    { fetching: false, stale: false, hasNext: false },
    reset,
  ]);
  window.history.replaceState(null, "", "/reset-password#old");
  render(
    <BrowserRouter>
      <ResetPasswordPage />
    </BrowserRouter>,
  );
  await user.type(screen.getByLabelText("New password"), "half-typed");

  window.history.replaceState(null, "", "/reset-password#new");
  act(() => {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(window.location.hash).toBe("");
  expect(screen.getByLabelText("New password")).toHaveValue("");

  await user.type(screen.getByLabelText("New password"), "Abcdef-123456");
  await user.type(screen.getByLabelText("Confirm password"), "Abcdef-123456");
  await user.click(screen.getByRole("button", { name: "Update password" }));
  await waitFor(() =>
    expect(reset).toHaveBeenCalledWith({
      token: "new",
      newPassword: "Abcdef-123456",
    }),
  );
});

it("keeps a newer link's token when an older one is redeemed late", () => {
  window.history.replaceState(null, "", "/reset-password#new");
  resolveLinkToken("reset", undefined);
  clearLinkToken("reset", "old");
  expect(resolveLinkToken("reset", undefined)).toBe("new");
  clearLinkToken("reset", "new");
  expect(resolveLinkToken("reset", undefined)).toBeNull();
});
