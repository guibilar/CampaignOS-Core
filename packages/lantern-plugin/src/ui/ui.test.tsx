// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  CharacterSheetSlotProps,
  CombatantCardSlotProps,
} from "@campaignos/plugin-sdk/ui";
import { afterEach, expect, it, vi } from "vitest";
import { CombatantCard } from "../combat/ui/CombatantCard";
import { LanternSheet } from "./LanternSheet";

afterEach(cleanup);

const values = { wits: 3, light: 2, vigorCurrent: 8, vigorMax: 10, harm: 4 };

function sheet(change: Partial<CharacterSheetSlotProps> = {}) {
  const props: CharacterSheetSlotProps = {
    entityId: "e",
    entityType: "Lantern Wayfarer",
    campaignId: "c",
    extensionValues: values,
    isWriter: true,
    onSave: vi.fn().mockResolvedValue(undefined),
    onSavePatch: vi.fn().mockResolvedValue(undefined),
    onRollDice: vi.fn().mockResolvedValue({ groups: [], total: 12 }),
    ...change,
  };
  render(<LanternSheet {...props} />);
  return props;
}

it("saves only the field that changed", async () => {
  const { onSavePatch } = sheet();
  const might = screen.getByLabelText("Might");
  await userEvent.type(might, "4");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(onSavePatch).toHaveBeenCalledExactlyOnceWith({ might: 4 });
});

it("spends Light with the check that used it", async () => {
  const { onRollDice, onSavePatch } = sheet();
  await userEvent.click(
    screen.getByRole("checkbox", { name: /Spend 1 Light/ }),
  );
  await userEvent.click(screen.getByRole("button", { name: /Roll Wits/ }));
  expect(onRollDice).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "skillCheck", modifier: 6 }),
  );
  expect(onSavePatch).toHaveBeenCalledWith({ light: 1 });
});

it("rolls from the saved sheet, not from a change that awaits approval", async () => {
  const { onRollDice } = sheet({
    extensionValues: { ...values, wits: 9 },
    savedExtensionValues: values,
    onSavePatch: undefined,
  });
  await userEvent.click(screen.getByRole("button", { name: "Roll Wits +3" }));
  expect(onRollDice).toHaveBeenCalledWith(
    expect.objectContaining({ modifier: 3 }),
  );
  // Light can't be paid while every change goes through the queue.
  expect(screen.queryByRole("checkbox", { name: /Spend 1 Light/ })).toBeNull();
});

it("says that the Light is still owed when only the roll went through", async () => {
  sheet({ onSavePatch: vi.fn().mockRejectedValue(new Error("offline")) });
  await userEvent.click(
    screen.getByRole("checkbox", { name: /Spend 1 Light/ }),
  );
  await userEvent.click(screen.getByRole("button", { name: /Roll Wits/ }));
  expect(await screen.findByText(/Light was not spent/)).toBeInTheDocument();
});

it("offers a reader no control", () => {
  sheet({ isWriter: false });
  expect(screen.queryAllByRole("button")).toEqual([]);
  expect(screen.getByLabelText("Might")).toBeDisabled();
});

it("locks what the entity is once that is set", () => {
  sheet({ entityType: "Lantern NPC", extensionValues: { isBeast: true } });
  expect(screen.getByLabelText(/Beast/)).toBeDisabled();
});

function card(change: Partial<CombatantCardSlotProps> = {}) {
  const props = {
    combatantId: "a",
    entityId: "a",
    entityType: "Lantern Wayfarer",
    entityName: "Ines",
    campaignId: "c",
    extensionValues: values,
    isWriter: true,
    isCurrentTurn: true,
    combatMode: "AUTOMATED",
    participant: { vitalsBand: null },
    participants: [
      { combatantId: "a", entityName: "Ines" },
      { combatantId: "b", entityName: "Moth" },
    ],
    pendingReaction: null,
    onUpdateCombatant: vi.fn().mockResolvedValue(undefined),
    onRollDice: vi.fn(),
    ...change,
  } as unknown as CombatantCardSlotProps;
  render(<CombatantCard {...props} />);
  return props;
}

it("deals harm to the chosen target, and never below 0", async () => {
  const { onUpdateCombatant } = card();
  await userEvent.selectOptions(screen.getByLabelText("Target"), "Moth");
  await userEvent.click(screen.getByRole("button", { name: "Deal 4 harm" }));
  const [target, update] = vi.mocked(onUpdateCombatant!).mock.calls[0]!;
  expect(target).toBe("b");
  expect(update({ vigorCurrent: 3, vigorMax: 6 }).vigorCurrent).toBe(0);
});

it("shows a masked combatant as a word only", () => {
  card({
    extensionValues: {},
    participant: {
      vitalsBand: "hurt",
    } as CombatantCardSlotProps["participant"],
  });
  expect(screen.getByText("Vigor: hurt")).toBeInTheDocument();
  expect(screen.queryByRole("meter")).toBeNull();
});
