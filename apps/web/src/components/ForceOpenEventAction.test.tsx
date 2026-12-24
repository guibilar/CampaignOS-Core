import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation } from "urql";

import { ForceOpenEventAction } from "./ForceOpenEventAction";
import { ForceOpenEventWindowDocument } from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn() };
});

const MEMBERS = [
  {
    userId: "user-1",
    role: "OWNER" as const,
    user: { displayName: "owner" },
  },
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
  forceOpenEventWindow = vi.fn().mockResolvedValue({
    data: { forceOpenEventWindow: { id: "ev-1", visibility: "PUBLIC" } },
  }),
  fetching = false,
  error = undefined as { graphQLErrors: unknown[] } | undefined,
} = {}) {
  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === ForceOpenEventWindowDocument) {
      return [{ fetching, error, stale: false }, forceOpenEventWindow];
    }
    throw new Error("Unexpected mutation in test");
  }) as never);
  return { forceOpenEventWindow };
}

function renderAction(visibility: "PUBLIC" | "STORYTELLER" = "PUBLIC") {
  return render(
    <ForceOpenEventAction
      campaignId="camp-1"
      eventId="ev-1"
      visibility={visibility}
      members={MEMBERS}
      idPrefix="test"
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ForceOpenEventAction", () => {
  it("starts collapsed, showing only the trigger button", () => {
    setupMutation();
    renderAction();

    expect(
      screen.getByRole("button", { name: "Open for player(s)" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("expands to show the target picker and Send/Cancel controls when clicked", async () => {
    setupMutation();
    const user = userEvent.setup();
    renderAction();

    await user.click(
      screen.getByRole("button", { name: "Open for player(s)" }),
    );

    expect(
      screen.getByRole("combobox", { name: "Open for player(s) target" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("collapses back to just the trigger when Cancel is clicked", async () => {
    setupMutation();
    const user = userEvent.setup();
    renderAction();

    await user.click(
      screen.getByRole("button", { name: "Open for player(s)" }),
    );
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Open for player(s)" }),
    ).toBeInTheDocument();
  });

  it("sends forceOpenEventWindow with an 'all players' target by default", async () => {
    const { forceOpenEventWindow } = setupMutation();
    const user = userEvent.setup();
    renderAction();

    await user.click(
      screen.getByRole("button", { name: "Open for player(s)" }),
    );
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(forceOpenEventWindow).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        eventId: "ev-1",
        target: { allPlayers: true, userIds: [] },
      },
    });
  });

  it("sends forceOpenEventWindow targeted at a single selected player", async () => {
    const { forceOpenEventWindow } = setupMutation();
    const user = userEvent.setup();
    renderAction();

    await user.click(
      screen.getByRole("button", { name: "Open for player(s)" }),
    );
    const picker = screen.getByRole("combobox", {
      name: "Open for player(s) target",
    });
    await user.click(picker);
    await user.click(screen.getByRole("option", { name: "player-two" }));
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(forceOpenEventWindow).toHaveBeenCalledWith({
      input: {
        campaignId: "camp-1",
        eventId: "ev-1",
        target: { allPlayers: false, userIds: ["user-2"] },
      },
    });
  });

  it("shows a success message once forceOpenEventWindow resolves", async () => {
    setupMutation();
    const user = userEvent.setup();
    renderAction();

    await user.click(
      screen.getByRole("button", { name: "Open for player(s)" }),
    );
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(screen.getByText("Opened.")).toBeInTheDocument();
  });

  it("surfaces an error when forceOpenEventWindow fails", async () => {
    setupMutation({
      forceOpenEventWindow: vi.fn().mockResolvedValue({ data: undefined }),
      error: {
        graphQLErrors: [{ message: "You are not allowed to do that." }],
      } as never,
    });
    const user = userEvent.setup();
    renderAction();

    await user.click(
      screen.getByRole("button", { name: "Open for player(s)" }),
    );
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(
      screen.getByText("You are not allowed to do that."),
    ).toBeInTheDocument();
  });

  it("warns that a Storyteller-only event will be made public", async () => {
    setupMutation();
    const user = userEvent.setup();
    renderAction("STORYTELLER");

    await user.click(
      screen.getByRole("button", { name: "Open for player(s)" }),
    );

    expect(screen.getByText(/makes it public/i)).toBeInTheDocument();
  });

  it("shows no warning for an event that is already public", async () => {
    setupMutation();
    const user = userEvent.setup();
    renderAction("PUBLIC");

    await user.click(
      screen.getByRole("button", { name: "Open for player(s)" }),
    );

    expect(screen.queryByText(/makes it public/i)).not.toBeInTheDocument();
  });

  // The warning informs, it doesn't gate. Pinned so nobody quietly adds a
  // second confirmation step to a control a Storyteller uses mid-scene.
  it("still sends on the first Send click while the warning is showing", async () => {
    const { forceOpenEventWindow } = setupMutation();
    const user = userEvent.setup();
    renderAction("STORYTELLER");

    await user.click(
      screen.getByRole("button", { name: "Open for player(s)" }),
    );
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(forceOpenEventWindow).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Opened.")).toBeInTheDocument();
  });
});
