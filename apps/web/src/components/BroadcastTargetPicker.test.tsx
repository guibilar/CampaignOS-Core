import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { BroadcastTargetPicker } from "./BroadcastTargetPicker";
import { ALL_PLAYERS_TARGET } from "../lib/broadcastTarget";
import type { BroadcastableMember } from "../lib/broadcastTarget";

const members: BroadcastableMember[] = [
  { userId: "user-1", role: "OWNER", user: { displayName: "owner" } },
  { userId: "user-2", role: "PLAYER", user: { displayName: "player" } },
  {
    userId: "user-3",
    role: "OBSERVER",
    user: { displayName: "observer" },
  },
  {
    userId: "user-4",
    role: "CO_STORYTELLER",
    user: { displayName: "co-st" },
  },
];

describe("BroadcastTargetPicker", () => {
  it("offers 'All players' plus only PLAYER/OBSERVER members, not Storyteller-tier ones", async () => {
    const user = userEvent.setup();
    render(
      <BroadcastTargetPicker
        members={members}
        value={ALL_PLAYERS_TARGET}
        onChange={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("combobox"));

    const options = screen
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).toEqual(["All players", "player", "observer"]);
  });

  it("defaults to 'All players' selected when value.allPlayers is true", () => {
    render(
      <BroadcastTargetPicker
        members={members}
        value={ALL_PLAYERS_TARGET}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByRole("combobox")).toHaveValue("All players");
  });

  it("reports { allPlayers: true, userIds: [] } when 'All players' is chosen", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <BroadcastTargetPicker
        members={members}
        value={{ allPlayers: false, userIds: ["user-2"] }}
        onChange={onChange}
      />,
    );

    const picker = screen.getByRole("combobox");
    await user.click(picker);
    await user.click(screen.getByRole("option", { name: "All players" }));

    expect(onChange).toHaveBeenCalledWith({ allPlayers: true, userIds: [] });
  });

  it("reports { allPlayers: false, userIds: [id] } when a specific member is chosen", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <BroadcastTargetPicker
        members={members}
        value={ALL_PLAYERS_TARGET}
        onChange={onChange}
      />,
    );

    const picker = screen.getByRole("combobox");
    await user.click(picker);
    await user.click(screen.getByRole("option", { name: "player" }));

    expect(onChange).toHaveBeenCalledWith({
      allPlayers: false,
      userIds: ["user-2"],
    });
  });

  it("disables the select when disabled is set", () => {
    render(
      <BroadcastTargetPicker
        members={members}
        value={ALL_PLAYERS_TARGET}
        onChange={vi.fn()}
        disabled
      />,
    );

    expect(screen.getByRole("combobox")).toBeDisabled();
  });
});
