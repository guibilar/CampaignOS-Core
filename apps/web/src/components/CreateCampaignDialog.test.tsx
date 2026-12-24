import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useMutation } from "urql";

import { CreateCampaignDialog } from "./CreateCampaignDialog";
import {
  CreateCampaignDocument,
  CreateCampaignFromScenarioDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn() };
});

function setupMocks({
  createCampaign = vi
    .fn()
    .mockResolvedValue({ data: { createCampaign: { id: "camp-1" } } }),
  createCampaignFromScenario = vi.fn().mockResolvedValue({
    data: { createCampaignFromScenario: { id: "camp-2" } },
  }),
} = {}) {
  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === CreateCampaignDocument) {
      return [{ fetching: false, stale: false }, createCampaign];
    }
    if (document === CreateCampaignFromScenarioDocument) {
      return [{ fetching: false, stale: false }, createCampaignFromScenario];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  return { createCampaign, createCampaignFromScenario };
}

function renderDialog(
  overrides: Partial<Parameters<typeof CreateCampaignDialog>[0]> = {},
) {
  const onClose = vi.fn();
  const onCreated = vi.fn();

  render(
    <CreateCampaignDialog
      open
      onClose={onClose}
      onCreated={onCreated}
      {...overrides}
    />,
  );

  return { onClose, onCreated };
}

describe("CreateCampaignDialog", () => {
  it("defaults the combat mode select to Automated and all features checked", () => {
    setupMocks();
    renderDialog();

    expect(screen.getByLabelText("Combat mode")).toHaveValue("AUTOMATED");
    expect(screen.getByLabelText("Sessions")).toBeChecked();
    expect(screen.getByLabelText("Timeline")).toBeChecked();
  });

  it("submits with defaults when nothing is changed", async () => {
    const { createCampaign } = setupMocks();
    const { onCreated } = renderDialog();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Name"), "New Campaign");
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(createCampaign).toHaveBeenCalledWith({
      input: {
        name: "New Campaign",
        description: null,
        disabledWindows: [],
        combatMode: "AUTOMATED",
        systemId: null,
      },
    });
    expect(onCreated).toHaveBeenCalled();
  });

  it("includes unchecked windows as disabledWindows on submit", async () => {
    const { createCampaign } = setupMocks();
    renderDialog();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Name"), "New Campaign");
    await user.click(screen.getByLabelText("Relationships"));
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(createCampaign).toHaveBeenCalledWith({
      input: {
        name: "New Campaign",
        description: null,
        disabledWindows: ["relationships"],
        combatMode: "AUTOMATED",
        systemId: null,
      },
    });
  });

  it("greys out Combat until a system with combat rules is picked", async () => {
    const { createCampaign } = setupMocks();
    renderDialog();
    const user = userEvent.setup();

    expect(screen.getByLabelText("Combat")).toBeDisabled();
    expect(screen.getByText(/Combat needs a game system/)).toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText("Game system"),
      "lanternfall",
    );
    expect(screen.getByLabelText("Combat")).toBeEnabled();
    expect(screen.queryByText(/Combat needs a game system/)).toBeNull();

    await user.selectOptions(screen.getByLabelText("Game system"), "");
    await user.type(screen.getByLabelText("Name"), "Core only");
    await user.click(screen.getByRole("button", { name: "Create" }));

    // Left on rather than read as unchecked: it submits no value while
    // greyed out.
    expect(createCampaign).toHaveBeenCalledWith({
      input: expect.objectContaining({ disabledWindows: [], systemId: null }),
    });
  });

  it("submits the selected combat mode", async () => {
    const { createCampaign } = setupMocks();
    renderDialog();
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Name"), "New Campaign");
    await user.selectOptions(screen.getByLabelText("Combat mode"), "MANUAL");
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(createCampaign).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ combatMode: "MANUAL" }),
      }),
    );
  });

  it("requires a name before submitting", () => {
    setupMocks();
    renderDialog();

    expect(screen.getByLabelText("Name")).toBeRequired();
  });

  it("resets the form when reopened", () => {
    setupMocks();
    const { rerender } = render(
      <CreateCampaignDialog
        open={false}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
    );

    rerender(
      <CreateCampaignDialog open onClose={vi.fn()} onCreated={vi.fn()} />,
    );

    expect(screen.getByLabelText("Name")).toHaveValue("");
  });
});

describe("CreateCampaignDialog starting from a scenario", () => {
  const scenarios = [
    {
      id: "scn-1",
      name: "The Haunting",
      description: null,
      disabledWindows: [],
      combatMode: "AUTOMATED" as const,
      combatTurnSeconds: 0,
      systemId: null,
      kind: "SCENARIO" as const,
      updatedAt: "2026-01-01T00:00:00.000Z",
      theme: null,
      members: [],
    },
  ];

  it("prefills an untouched name from the scenario, and clears it again for a blank campaign", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderDialog({ scenarios });

    await user.selectOptions(screen.getByLabelText("Start from"), "scn-1");
    expect(screen.getByLabelText("Name")).toHaveValue("The Haunting");

    await user.selectOptions(screen.getByLabelText("Start from"), "");
    expect(screen.getByLabelText("Name")).toHaveValue("");
  });

  it("keeps a name typed before the scenario was picked", async () => {
    setupMocks();
    const user = userEvent.setup();
    renderDialog({ scenarios });

    await user.type(screen.getByLabelText("Name"), "Tuesday group");
    await user.selectOptions(screen.getByLabelText("Start from"), "scn-1");
    expect(screen.getByLabelText("Name")).toHaveValue("Tuesday group");

    await user.selectOptions(screen.getByLabelText("Start from"), "");
    expect(screen.getByLabelText("Name")).toHaveValue("Tuesday group");
  });

  // Regression: the dialog used to call form.reset() when it opened, which
  // snapped the controlled "Start from" select back to "Blank campaign" in
  // the DOM while state still held the seeded scenario.
  it("shows, and submits, the scenario it was opened with", async () => {
    const { createCampaign, createCampaignFromScenario } = setupMocks();
    const user = userEvent.setup();
    const props = { onClose: vi.fn(), onCreated: vi.fn(), scenarios };
    const { rerender } = render(
      <CreateCampaignDialog open={false} initialScenarioId={null} {...props} />,
    );
    rerender(
      <CreateCampaignDialog open initialScenarioId="scn-1" {...props} />,
    );

    expect(screen.getByLabelText("Start from")).toHaveValue("scn-1");
    expect(screen.getByLabelText("Name")).toHaveValue("The Haunting");
    expect(screen.queryByLabelText("Game system")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(createCampaignFromScenario).toHaveBeenCalledWith({
      input: { scenarioId: "scn-1", name: "The Haunting", description: "" },
    });
    expect(createCampaign).not.toHaveBeenCalled();
  });

  it("prefills the scenario's description and sends exactly what the box holds", async () => {
    const { createCampaignFromScenario } = setupMocks();
    const user = userEvent.setup();
    renderDialog({
      scenarios: [{ ...scenarios[0], description: "A house on the hill" }],
    });

    await user.selectOptions(screen.getByLabelText("Start from"), "scn-1");
    expect(screen.getByLabelText("Description")).toHaveValue(
      "A house on the hill",
    );

    // Cleared on purpose: the campaign gets no description, not the
    // scenario's.
    await user.clear(screen.getByLabelText("Description"));
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(createCampaignFromScenario).toHaveBeenCalledWith({
      input: { scenarioId: "scn-1", name: "The Haunting", description: "" },
    });
  });

  it("lets a blank campaign be picked after opening on a scenario", async () => {
    const { createCampaign, createCampaignFromScenario } = setupMocks();
    const user = userEvent.setup();
    const props = { onClose: vi.fn(), onCreated: vi.fn(), scenarios };
    const { rerender } = render(
      <CreateCampaignDialog open={false} initialScenarioId={null} {...props} />,
    );
    rerender(
      <CreateCampaignDialog open initialScenarioId="scn-1" {...props} />,
    );

    await user.selectOptions(screen.getByLabelText("Start from"), "");
    expect(screen.getByLabelText("Game system")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Name"), "Fresh start");
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(createCampaign).toHaveBeenCalled();
    expect(createCampaignFromScenario).not.toHaveBeenCalled();
  });

  it("re-seeds the picker when reopened with the same scenario", () => {
    setupMocks();
    const props = { onClose: vi.fn(), onCreated: vi.fn(), scenarios };
    const { rerender } = render(
      <CreateCampaignDialog open initialScenarioId="scn-1" {...props} />,
    );
    expect(screen.getByLabelText("Start from")).toHaveValue("scn-1");

    rerender(
      <CreateCampaignDialog
        open={false}
        initialScenarioId="scn-1"
        {...props}
      />,
    );
    rerender(
      <CreateCampaignDialog open initialScenarioId="scn-1" {...props} />,
    );

    expect(screen.getByLabelText("Start from")).toHaveValue("scn-1");
    expect(screen.getByLabelText("Name")).toHaveValue("The Haunting");
  });
});
