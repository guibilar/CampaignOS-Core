import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";
import { CombinedError } from "urql";

import { AccountPage } from "./AccountPage";
import { DeleteMyAccountDocument, UploadAvatarDocument } from "../gql/graphql";

const navigateMock = vi.fn();

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

function mockChangePassword(result: unknown) {
  const changePassword = vi.fn().mockResolvedValue(result);
  vi.mocked(useMutation).mockReturnValue([
    { fetching: false, stale: false } as never,
    changePassword as never,
  ]);
  return changePassword;
}

function renderPage() {
  return render(
    <MemoryRouter>
      <AccountPage />
    </MemoryRouter>,
  );
}

async function fillForm(
  user: ReturnType<typeof userEvent.setup>,
  {
    current = "current-secret",
    next = "brand-new-secret",
    confirm = "brand-new-secret",
  } = {},
) {
  await user.type(screen.getByLabelText("Current password"), current);
  await user.type(screen.getByLabelText("New password"), next);
  await user.type(screen.getByLabelText("Confirm new password"), confirm);
  await user.click(screen.getByRole("button", { name: "Change password" }));
}

describe("AccountPage", () => {
  beforeEach(() => {
    vi.mocked(useQuery).mockReturnValue([
      {
        data: {
          me: {
            id: "user-1",
            email: "user@example.com",
            campaignOsNumber: "482910375",
            displayName: "Ada",
            avatarUrl: null,
            role: "USER",
          },
        },
        fetching: false,
        stale: false,
      } as never,
      vi.fn() as never,
    ]);
  });

  it("asks for the same 12-character minimum the server enforces", () => {
    mockChangePassword({ data: {} });
    renderPage();

    const password = screen.getByLabelText("New password");
    // Was 6, so the browser happily let 6–11 characters through to be
    // refused by the server.
    expect(password).toHaveAttribute("minLength", "12");
    expect(password).toHaveAccessibleDescription("At least 12 characters.");
    expect(screen.getByLabelText("Confirm new password")).toHaveAttribute(
      "minLength",
      "12",
    );
  });

  it("shows who is signed in and their current display name", () => {
    mockChangePassword({ data: {} });
    renderPage();

    expect(screen.getByText(/user@example\.com/)).toBeInTheDocument();
    expect(screen.getByLabelText("Display name")).toHaveValue("Ada");
  });

  // This page is the only place anyone can look up their own number, and
  // it's what an Owner needs before they can send an invite.
  it("shows the CampaignOS number and copies it to the clipboard", async () => {
    mockChangePassword({ data: {} });
    // Provides the clipboard jsdom lacks, and detaches it again on cleanup.
    const user = userEvent.setup();
    renderPage();

    expect(screen.getByText("482910375")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Copy CampaignOS number" }),
    );

    expect(await navigator.clipboard.readText()).toBe("482910375");
    expect(
      screen.getByRole("button", { name: "Copied CampaignOS number" }),
    ).toBeInTheDocument();
  });

  it("resets the Copied state after a short delay and clears the timer on unmount", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    try {
      mockChangePassword({ data: {} });
      const { unmount } = renderPage();
      const copy = () =>
        act(async () => {
          fireEvent.click(
            screen.getByRole("button", { name: "Copy CampaignOS number" }),
          );
        });

      await copy();
      expect(
        screen.getByRole("button", { name: "Copied CampaignOS number" }),
      ).toBeInTheDocument();

      await act(async () => {
        vi.advanceTimersByTime(3000);
      });
      expect(
        screen.getByRole("button", { name: "Copy CampaignOS number" }),
      ).toBeInTheDocument();

      await copy();
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("submits the current and new password", async () => {
    const changePassword = mockChangePassword({ data: { changePassword: {} } });
    const user = userEvent.setup();
    renderPage();

    await fillForm(user);

    expect(changePassword).toHaveBeenCalledWith({
      input: {
        currentPassword: "current-secret",
        newPassword: "brand-new-secret",
      },
    });
    expect(
      screen.getByText(/Other devices have been signed out/),
    ).toBeInTheDocument();
  });

  // Caught client-side: sending a mistyped confirmation would end every
  // other session for a password the user didn't mean to set.
  it("refuses to submit when the confirmation doesn't match", async () => {
    const changePassword = mockChangePassword({ data: {} });
    const user = userEvent.setup();
    renderPage();

    await fillForm(user, {
      next: "brand-new-secret",
      confirm: "brand-old-secret",
    });

    expect(changePassword).not.toHaveBeenCalled();
    expect(screen.getByText(/don't match/)).toBeInTheDocument();
  });

  it("surfaces a rejected current password", async () => {
    mockChangePassword({
      error: new CombinedError({
        graphQLErrors: [{ message: "Your current password is incorrect." }],
      }),
    });
    const user = userEvent.setup();
    renderPage();

    await fillForm(user);

    expect(
      screen.getByText("Your current password is incorrect."),
    ).toBeInTheDocument();
  });
});

describe("AccountPage avatar", () => {
  function mockUploadAvatar(uploadAvatar: ReturnType<typeof vi.fn>) {
    vi.mocked(useMutation).mockImplementation(((document: unknown) => {
      if (document === UploadAvatarDocument) {
        return [{ fetching: false, stale: false }, uploadAvatar] as never;
      }
      return [{ fetching: false, stale: false }, vi.fn()] as never;
    }) as never);
  }

  function imageFile(size: number) {
    const file = new File(["bytes"], "avatar.png", { type: "image/png" });
    Object.defineProperty(file, "size", { value: size });
    return file;
  }

  beforeEach(() => {
    vi.mocked(useQuery).mockReturnValue([
      {
        data: {
          me: {
            id: "user-1",
            email: "user@example.com",
            campaignOsNumber: "482910375",
            displayName: "Ada",
            avatarUrl: null,
            role: "USER",
          },
        },
        fetching: false,
        stale: false,
      } as never,
      vi.fn() as never,
    ]);
  });

  it("opens the crop editor before uploading a picked picture", async () => {
    const uploadAvatar = vi
      .fn()
      .mockResolvedValue({ data: { uploadAvatar: { id: "user-1" } } });
    mockUploadAvatar(uploadAvatar);
    const user = userEvent.setup();
    renderPage();

    const file = imageFile(1024);
    await user.upload(
      document.querySelector('input[type="file"]') as HTMLInputElement,
      file,
    );

    expect(uploadAvatar).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Use original" }));

    expect(uploadAvatar).toHaveBeenCalledWith({ file });
  });

  // This page had no client-side size check at all before the shared hook —
  // it leaned entirely on the server to bounce an oversize file. The check
  // sits on "Use original": cropping re-encodes under the cap, so an
  // oversize picture still opens the editor.
  it("opens the editor for an oversized picture but refuses to send it as-is", async () => {
    const uploadAvatar = vi.fn();
    mockUploadAvatar(uploadAvatar);
    const user = userEvent.setup();
    renderPage();

    await user.upload(
      document.querySelector('input[type="file"]') as HTMLInputElement,
      imageFile(6 * 1024 * 1024),
    );
    expect(
      screen.getByRole("heading", { name: "Crop image" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Use original" }));

    expect(
      screen.getByText("File size exceeds the maximum limit of 5MB."),
    ).toBeInTheDocument();
    expect(uploadAvatar).not.toHaveBeenCalled();
  });
});

describe("AccountPage delete account", () => {
  // jsdom's location.assign is a non-configurable stub that throws; swap the
  // whole location for a plain object carrying a mock assign.
  const realLocation = window.location;
  let assignMock: ReturnType<typeof vi.fn>;

  function mockDelete(deleteMyAccount: ReturnType<typeof vi.fn>) {
    // Distinguish the deletion mutation from every other execute on the page
    // (all inert here) so only the delete flow is exercised.
    vi.mocked(useMutation).mockImplementation(((document: unknown) => {
      if (document === DeleteMyAccountDocument) {
        return [{ fetching: false, stale: false }, deleteMyAccount] as never;
      }
      return [{ fetching: false, stale: false }, vi.fn()] as never;
    }) as never);
  }

  beforeEach(() => {
    navigateMock.mockClear();
    localStorage.clear();
    assignMock = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...realLocation, assign: assignMock },
    });
    vi.mocked(useQuery).mockReturnValue([
      {
        data: {
          me: {
            id: "user-1",
            email: "user@example.com",
            campaignOsNumber: "482910375",
            displayName: "Ada",
            avatarUrl: null,
            role: "USER",
          },
        },
        fetching: false,
        stale: false,
      } as never,
      vi.fn() as never,
    ]);
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: realLocation,
    });
  });

  async function submitDelete(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "Delete account" }));
    // Two fields carry "Confirm your password" (email change + delete); target
    // the delete one by id.
    await user.type(
      screen.getByLabelText("Confirm your password", {
        selector: "#deletePassword",
      }),
      "hunter2",
    );
    await user.click(screen.getByRole("button", { name: "Delete my account" }));
  }

  it("clears a refused deletion's error on Cancel", async () => {
    mockDelete(
      vi.fn().mockResolvedValue({ error: new Error("Wrong password.") }),
    );
    const user = userEvent.setup();
    renderPage();
    await submitDelete(user);
    const alert = await screen.findByRole("alert");
    const message = alert.textContent!;

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText(message)).not.toBeInTheDocument();
  });

  it("on success clears campaignos: storage and hard-navigates to /login", async () => {
    localStorage.setItem("campaignos:desktop:c1", "{}");
    localStorage.setItem("keep-me", "1");
    const deleteMyAccount = vi
      .fn()
      .mockResolvedValue({ data: { deleteMyAccount: true } });
    mockDelete(deleteMyAccount);
    const user = userEvent.setup();
    renderPage();

    await submitDelete(user);

    expect(deleteMyAccount).toHaveBeenCalledWith({
      currentPassword: "hunter2",
    });
    // A full-page load (not an in-SPA navigate) recreates the urql singleton
    // with an empty cache, closing the cross-user leak.
    expect(assignMock).toHaveBeenCalledWith("/login");
    expect(navigateMock).not.toHaveBeenCalledWith("/login");
    expect(localStorage.getItem("campaignos:desktop:c1")).toBeNull();
    expect(localStorage.getItem("keep-me")).toBe("1");
  });

  it("on failure shows the error and does not reset or redirect", async () => {
    localStorage.setItem("campaignos:desktop:c1", "{}");
    const deleteMyAccount = vi.fn().mockResolvedValue({
      error: new CombinedError({
        graphQLErrors: [{ message: "That password is incorrect." }],
      }),
    });
    mockDelete(deleteMyAccount);
    const user = userEvent.setup();
    renderPage();

    await submitDelete(user);

    expect(deleteMyAccount).toHaveBeenCalled();
    // Account still exists: no cache/storage reset, no navigation.
    expect(assignMock).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalledWith("/login");
    expect(localStorage.getItem("campaignos:desktop:c1")).toBe("{}");
    expect(screen.getByText("That password is incorrect.")).toBeInTheDocument();
  });
});
