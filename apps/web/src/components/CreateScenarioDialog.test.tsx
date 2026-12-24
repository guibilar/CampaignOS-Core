import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useMutation } from "urql";

import { CreateScenarioDialog } from "./CreateScenarioDialog";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn() };
});

describe("CreateScenarioDialog", () => {
  it("greys out Combat until a system with combat rules is picked", async () => {
    const createScenario = vi
      .fn()
      .mockResolvedValue({ data: { createScenario: { id: "scn-1" } } });
    vi.mocked(useMutation).mockReturnValue([
      { fetching: false, stale: false },
      createScenario,
    ] as never);
    const onCreated = vi.fn();
    render(
      <CreateScenarioDialog open onClose={vi.fn()} onCreated={onCreated} />,
    );
    const user = userEvent.setup();

    expect(screen.getByLabelText("Combat")).toBeDisabled();
    await user.selectOptions(
      screen.getByLabelText("Game system"),
      "lanternfall",
    );
    expect(screen.getByLabelText("Combat")).toBeEnabled();
    await user.click(screen.getByLabelText("Combat"));
    await user.type(screen.getByLabelText("Name"), "The Haunting");
    await user.click(screen.getByRole("button", { name: "Create and open" }));

    expect(createScenario).toHaveBeenCalledWith({
      input: expect.objectContaining({
        disabledWindows: ["combat"],
        systemId: "lanternfall",
      }),
    });
    expect(onCreated).toHaveBeenCalledWith("scn-1");
  });
});
