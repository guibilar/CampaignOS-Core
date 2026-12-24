import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useMutation } from "urql";

import { ManageCampaignModal } from "./ManageCampaignModal";
import {
  ArchiveCampaignDocument,
  CopyCampaignAsScenarioDocument,
  UpdateCampaignDocument,
} from "../gql/graphql";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn() };
});

const campaign = { id: "camp-1", name: "Old Name", description: "Old desc" };

function setupMocks({
  updateCampaign = vi
    .fn()
    .mockResolvedValue({ data: { updateCampaign: { id: "camp-1" } } }),
  archiveCampaign = vi
    .fn()
    .mockResolvedValue({ data: { archiveCampaign: true } }),
  copyCampaignAsScenario = vi.fn().mockResolvedValue({
    data: { copyCampaignAsScenario: { id: "scen-1" } },
  }),
} = {}) {
  vi.mocked(useMutation).mockImplementation(((document: unknown) => {
    if (document === UpdateCampaignDocument) {
      return [{ fetching: false, stale: false }, updateCampaign];
    }
    if (document === ArchiveCampaignDocument) {
      return [{ fetching: false, stale: false }, archiveCampaign];
    }
    if (document === CopyCampaignAsScenarioDocument) {
      return [{ fetching: false, stale: false }, copyCampaignAsScenario];
    }

    throw new Error("Unexpected mutation in test");
  }) as never);

  return { updateCampaign, archiveCampaign, copyCampaignAsScenario };
}

function renderModal(
  overrides: Partial<Parameters<typeof ManageCampaignModal>[0]> = {},
) {
  const onClose = vi.fn();
  const onUpdated = vi.fn();
  const onArchived = vi.fn();

  render(
    <ManageCampaignModal
      open
      campaign={campaign}
      onClose={onClose}
      onUpdated={onUpdated}
      onArchived={onArchived}
      {...overrides}
    />,
  );

  return { onClose, onUpdated, onArchived };
}

describe("ManageCampaignModal", () => {
  it("prefills name and description from the campaign", () => {
    setupMocks();
    renderModal();

    expect(screen.getByLabelText("Name")).toHaveValue("Old Name");
    expect(screen.getByLabelText("Description")).toHaveValue("Old desc");
  });

  // The server refuses a system change while entities of the current system
  // exist; the hint used to promise the opposite.
  it("explains when the game system can change", () => {
    setupMocks();
    renderModal();

    expect(
      screen.getByText(
        /can only change while no entity uses the current system/,
      ),
    ).toBeInTheDocument();
  });

  it("warns before a system change that the old system's state is cleared", async () => {
    const { updateCampaign } = setupMocks();
    renderModal({ campaign: { ...campaign, systemId: "lanternfall" } });
    const user = userEvent.setup();

    expect(screen.queryByText(/Saving switches the game system/)).toBeNull();
    await user.selectOptions(screen.getByLabelText("Game system"), "");

    expect(
      screen.getByText(/combat encounter in progress.*is\s+cleared/s),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(updateCampaign).toHaveBeenCalledWith({
      input: { id: "camp-1", systemId: null },
    });
  });

  it("greys out Combat for a system without combat rules and keeps its stored state", async () => {
    const { updateCampaign } = setupMocks();
    renderModal({
      campaign: {
        ...campaign,
        systemId: "lanternfall",
        disabledWindows: ["combat"],
      },
    });
    const user = userEvent.setup();

    expect(screen.getByLabelText("Combat")).toBeEnabled();
    await user.selectOptions(screen.getByLabelText("Game system"), "");
    expect(screen.getByLabelText("Combat")).toBeDisabled();
    expect(screen.getByText(/Combat needs a game system/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save" }));

    // The greyed box submits nothing; that must not read as a flip.
    expect(updateCampaign).toHaveBeenCalledWith({
      input: { id: "camp-1", systemId: null },
    });
  });

  it("submits the combat turn length the owner typed", async () => {
    const { updateCampaign } = setupMocks();
    renderModal({ campaign: { ...campaign, combatTurnSeconds: 30 } });
    const user = userEvent.setup();

    const field = screen.getByLabelText("Combat turn length (seconds)");
    expect(field).toHaveValue(30);

    await user.clear(field);
    await user.type(field, "45");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateCampaign).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ combatTurnSeconds: 45 }),
      }),
    );
  });

  it("reads a cleared turn length as 0 rather than NaN", async () => {
    const { updateCampaign } = setupMocks();
    renderModal({ campaign: { ...campaign, combatTurnSeconds: 30 } });
    const user = userEvent.setup();

    await user.clear(screen.getByLabelText("Combat turn length (seconds)"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    // A blank field means "this table doesn't time turns" — it must not reach
    // the mutation as NaN, which the API would reject as a bad Int.
    expect(updateCampaign).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ combatTurnSeconds: 0 }),
      }),
    );
  });

  it("submits updated name/description and calls onUpdated", async () => {
    const { updateCampaign } = setupMocks();
    const { onUpdated } = renderModal();
    const user = userEvent.setup();

    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "New Name");
    await user.clear(screen.getByLabelText("Description"));
    await user.type(screen.getByLabelText("Description"), "New desc");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // Only what was edited — every other field stays out of the write.
    expect(updateCampaign).toHaveBeenCalledWith({
      input: { id: "camp-1", name: "New Name", description: "New desc" },
    });
    expect(onUpdated).toHaveBeenCalled();
  });

  it("leaves requireSheetApproval out of a scenario's update", async () => {
    const { updateCampaign } = setupMocks();
    renderModal({
      campaign: { ...campaign, kind: "SCENARIO", requireSheetApproval: true },
    });
    const user = userEvent.setup();

    await user.type(screen.getByLabelText("Name"), "!");
    await user.click(screen.getByRole("button", { name: "Save" }));

    const input = updateCampaign.mock.calls[0][0].input;
    expect(input).not.toHaveProperty("requireSheetApproval");
  });

  it("cuts the default scenario name to the name limit", async () => {
    setupMocks();
    renderModal({ campaign: { ...campaign, name: "n".repeat(250) } });
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Copy as scenario" }));

    const field = screen.getByLabelText("Scenario name") as HTMLInputElement;
    expect(field.value.length).toBe(255);
  });

  it("prefills unchecked boxes for windows already disabled", () => {
    setupMocks();
    renderModal({
      campaign: { ...campaign, disabledWindows: ["timeline", "maps"] },
    });

    expect(screen.getByLabelText("Timeline")).not.toBeChecked();
    expect(screen.getByLabelText("Maps")).not.toBeChecked();
    expect(screen.getByLabelText("Sessions")).toBeChecked();
  });

  it("includes unchecked windows as disabledWindows on save", async () => {
    const { updateCampaign } = setupMocks();
    renderModal();
    const user = userEvent.setup();

    await user.click(screen.getByLabelText("Relationships"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateCampaign).toHaveBeenCalledWith({
      input: { id: "camp-1", disabledWindows: ["relationships"] },
    });
  });

  it("sends nothing it wasn't asked to change, so it can't revert a concurrent edit", async () => {
    const { updateCampaign } = setupMocks();
    const { onUpdated } = renderModal({
      campaign: {
        ...campaign,
        combatMode: "MANUAL",
        combatTurnSeconds: 30,
        requireSheetApproval: true,
        systemId: "lanternfall",
        disabledWindows: ["maps"],
      },
    });
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateCampaign).not.toHaveBeenCalled();
    expect(onUpdated).toHaveBeenCalled();
  });

  it("applies a flipped toggle over the latest list, keeping others' changes", async () => {
    const { updateCampaign } = setupMocks();
    const onUpdated = vi.fn();
    const props = {
      open: true,
      onClose: vi.fn(),
      onUpdated,
      onArchived: vi.fn(),
    };
    const { rerender } = render(
      <ManageCampaignModal {...props} campaign={campaign} />,
    );
    const user = userEvent.setup();

    // Someone else switches Maps off while this modal is open; the refetched
    // campaign arrives without resetting the form.
    rerender(
      <ManageCampaignModal
        {...props}
        campaign={{ ...campaign, disabledWindows: ["maps"] }}
      />,
    );
    await user.click(screen.getByLabelText("Relationships"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateCampaign).toHaveBeenCalledWith({
      input: { id: "camp-1", disabledWindows: ["relationships", "maps"] },
    });
  });

  it("prefills the combat mode select from the campaign, defaulting to Automated", () => {
    setupMocks();
    renderModal();

    expect(screen.getByLabelText("Combat mode")).toHaveValue("AUTOMATED");
  });

  it("prefills Manual when the campaign is already set to it", () => {
    setupMocks();
    renderModal({ campaign: { ...campaign, combatMode: "MANUAL" } });

    expect(screen.getByLabelText("Combat mode")).toHaveValue("MANUAL");
  });

  it("submits the selected combat mode on save", async () => {
    const { updateCampaign } = setupMocks();
    renderModal();
    const user = userEvent.setup();

    await user.selectOptions(screen.getByLabelText("Combat mode"), "MANUAL");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(updateCampaign).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ combatMode: "MANUAL" }),
      }),
    );
  });

  it("closes without saving on Cancel", async () => {
    setupMocks();
    const { onClose } = renderModal();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalled();
  });

  it("requires a confirm step before archiving", async () => {
    const { archiveCampaign } = setupMocks();
    renderModal();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Archive campaign" }));

    expect(archiveCampaign).not.toHaveBeenCalled();
    expect(screen.getByText(/Archive "Old Name"\?/)).toBeInTheDocument();
  });

  it("archives after confirming and calls onArchived", async () => {
    const { archiveCampaign } = setupMocks();
    const { onArchived } = renderModal();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Archive campaign" }));
    await user.click(screen.getByRole("button", { name: "Confirm archive" }));

    expect(archiveCampaign).toHaveBeenCalledWith({ id: "camp-1" });
    expect(onArchived).toHaveBeenCalled();
  });

  it("backs out of the archive confirmation without archiving", async () => {
    const { archiveCampaign } = setupMocks();
    renderModal();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Archive campaign" }));
    await user.click(screen.getByRole("button", { name: "Never mind" }));

    expect(archiveCampaign).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Archive campaign" }),
    ).toBeInTheDocument();
  });
});
