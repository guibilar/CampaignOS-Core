import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation } from "urql";

import { ShareImageAction } from "./ShareImageAction";
import { ForceOpenImageWindowDocument } from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn() };
});

const MEMBERS = [
  { userId: "user-1", role: "OWNER" as const, user: { displayName: "owner" } },
  {
    userId: "user-2",
    role: "PLAYER" as const,
    user: { displayName: "player-two" },
  },
  {
    userId: "user-3",
    role: "OBSERVER" as const,
    user: { displayName: "observer" },
  },
];

function setupMutation({
  forceOpenImageWindow = vi
    .fn()
    .mockResolvedValue({ data: { forceOpenImageWindow: true } }),
  fetching = false,
  error = undefined as { graphQLErrors: unknown[] } | undefined,
} = {}) {
  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === ForceOpenImageWindowDocument) {
      return [{ fetching, error, stale: false }, forceOpenImageWindow];
    }
    throw new Error("Unexpected mutation in test");
  }) as never);
  return { forceOpenImageWindow };
}

function renderAction() {
  return render(
    <ShareImageAction
      campaignId="camp-1"
      imagePath="/uploads/e-1/portrait.png"
      members={MEMBERS}
      idPrefix="test"
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ShareImageAction", () => {
  it("starts collapsed, showing only the trigger button", () => {
    setupMutation();
    renderAction();

    expect(
      screen.getByRole("button", { name: "Show to players" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("expands to a caption field, a target picker and Send/Cancel", async () => {
    setupMutation();
    const user = userEvent.setup();
    renderAction();

    await user.click(screen.getByRole("button", { name: "Show to players" }));

    expect(
      screen.getByRole("textbox", { name: "Caption (optional)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Show to players target" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("sends the stored path to all players by default, with an empty caption", async () => {
    const { forceOpenImageWindow } = setupMutation();
    const user = userEvent.setup();
    renderAction();

    await user.click(screen.getByRole("button", { name: "Show to players" }));
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(forceOpenImageWindow).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        imagePath: "/uploads/e-1/portrait.png",
        caption: "",
        target: { allPlayers: true, userIds: [] },
      },
    });
  });

  it("sends the typed caption, targeted at one player", async () => {
    const { forceOpenImageWindow } = setupMutation();
    const user = userEvent.setup();
    renderAction();

    await user.click(screen.getByRole("button", { name: "Show to players" }));
    await user.type(
      screen.getByRole("textbox", { name: "Caption (optional)" }),
      "A face at the window",
    );
    await user.click(
      screen.getByRole("combobox", { name: "Show to players target" }),
    );
    await user.click(screen.getByRole("option", { name: "player-two" }));
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(forceOpenImageWindow).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        imagePath: "/uploads/e-1/portrait.png",
        caption: "A face at the window",
        target: { allPlayers: false, userIds: ["user-2"] },
      },
    });
  });

  it("confirms once the push resolves", async () => {
    setupMutation();
    const user = userEvent.setup();
    renderAction();

    await user.click(screen.getByRole("button", { name: "Show to players" }));
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(screen.getByText("Shown.")).toBeInTheDocument();
  });

  it("surfaces an error when the push fails", async () => {
    setupMutation({
      forceOpenImageWindow: vi.fn().mockResolvedValue({ data: undefined }),
      error: {
        graphQLErrors: [
          { message: "That image does not belong to this campaign." },
        ],
      } as never,
    });
    const user = userEvent.setup();
    renderAction();

    await user.click(screen.getByRole("button", { name: "Show to players" }));
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(
      screen.getByText("That image does not belong to this campaign."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Shown.")).not.toBeInTheDocument();
  });
});
