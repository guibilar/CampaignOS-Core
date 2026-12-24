import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useMutation } from "urql";

import { AdminInviteDialog } from "./AdminInviteDialog";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn() };
});

function mockCreateInvite(
  result: unknown,
  state: { fetching?: boolean; error?: unknown } = {},
) {
  const createInvite = vi.fn().mockResolvedValue(result);
  vi.mocked(useMutation).mockReturnValue([
    { fetching: false, stale: false, ...state } as never,
    createInvite as never,
  ]);
  return createInvite;
}

function renderDialog(overrides: { open?: boolean } = {}) {
  const onClose = vi.fn();
  const onInvited = vi.fn();

  render(
    <AdminInviteDialog
      open={overrides.open ?? true}
      onClose={onClose}
      onInvited={onInvited}
    />,
  );

  return { onClose, onInvited };
}

describe("AdminInviteDialog", () => {
  it("renders an email-only form, no role picker", () => {
    mockCreateInvite({ data: undefined });
    renderDialog();

    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.queryByLabelText("Role")).not.toBeInTheDocument();
  });

  it("submits the email and calls onInvited on success", async () => {
    const createInvite = mockCreateInvite({
      data: { createAdminInvite: { id: "invite-1" } },
    });
    const user = userEvent.setup();
    const { onInvited } = renderDialog();

    await user.type(screen.getByLabelText("Email"), "invitee@example.com");
    await user.click(screen.getByRole("button", { name: "Send invite" }));

    expect(createInvite).toHaveBeenCalledWith({
      input: { email: "invitee@example.com" },
    });
    expect(onInvited).toHaveBeenCalled();
  });

  it("does not call onInvited when the mutation returns no data", async () => {
    mockCreateInvite({ data: undefined });
    const user = userEvent.setup();
    const { onInvited } = renderDialog();

    await user.type(screen.getByLabelText("Email"), "invitee@example.com");
    await user.click(screen.getByRole("button", { name: "Send invite" }));

    expect(onInvited).not.toHaveBeenCalled();
  });

  it("shows the GraphQL error once this opening has submitted", async () => {
    mockCreateInvite(
      { data: undefined },
      {
        error: {
          graphQLErrors: [
            { message: 'An account with "taken@example.com" already exists.' },
          ],
        },
      },
    );
    const user = userEvent.setup();
    renderDialog();

    // urql keeps the last attempt's error; a fresh opening must not show it.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Email"), "taken@example.com");
    await user.click(screen.getByRole("button", { name: "Send invite" }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      'An account with "taken@example.com" already exists.',
    );
  });
});
