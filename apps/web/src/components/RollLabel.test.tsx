import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RollLabel } from "./RollLabel";
import { describeRoll, DICE_LOG_COMPONENTS } from "../lib/pluginUI";

vi.mock("../lib/pluginUI", () => ({
  describeRoll: vi.fn(),
  DICE_LOG_COMPONENTS: {} as Record<string, unknown>,
}));

const ROLL = {
  label: "Handful of dice" as string | null,
  kind: null as string | null,
  metadataJson: null as string | null,
  groups: [{ sides: 100, count: 1, sign: 1, results: [42] }],
  modifier: 0,
  total: 42,
};

describe("RollLabel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(DICE_LOG_COMPONENTS)) {
      delete (DICE_LOG_COMPONENTS as Record<string, unknown>)[key];
    }
  });

  it("renders the roll's own label when it has no registered kind", () => {
    vi.mocked(describeRoll).mockReturnValue(null);

    render(<RollLabel roll={ROLL} />);

    expect(screen.getByText("Handful of dice")).toBeInTheDocument();
  });

  it("renders nothing for an unlabelled roll with no kind", () => {
    vi.mocked(describeRoll).mockReturnValue(null);

    const { container } = render(<RollLabel roll={{ ...ROLL, label: null }} />);

    expect(container).toBeEmptyDOMElement();
  });

  // For the surfaces where this line is the only place a roll is named — the
  // mobile drawer has no separate notation column the way the desktop feed's
  // header does.
  it("falls back to the caller's text for an unlabelled roll with no kind", () => {
    vi.mocked(describeRoll).mockReturnValue(null);

    render(<RollLabel roll={{ ...ROLL, label: null }} fallback="1d100" />);

    expect(screen.getByText("1d100")).toBeInTheDocument();
  });

  it("prefers the roll's own label over the fallback", () => {
    vi.mocked(describeRoll).mockReturnValue(null);

    render(<RollLabel roll={ROLL} fallback="1d100" />);

    expect(screen.getByText("Handful of dice")).toBeInTheDocument();
    expect(screen.queryByText("1d100")).not.toBeInTheDocument();
  });

  // The regression this whole extension point exists for: a kind whose
  // plugin ships no renderer used to leave the surface printing whatever was
  // in `label` — which, before roll kinds, was an encoded JSON payload.
  it("renders the host's own badge for a registered kind with no plugin renderer", () => {
    vi.mocked(describeRoll).mockReturnValue({
      kind: "lanternfall:boutOfMadness",
      metadata: {},
      description: {
        summary: "Lamp Gutters",
        tier: "fumble",
        detail: "Paranoia",
      },
    });

    render(<RollLabel roll={{ ...ROLL, label: null }} />);

    expect(screen.getByText("Lamp Gutters")).toBeInTheDocument();
    expect(screen.getByText("Paranoia")).toBeInTheDocument();
    // The tier is an enum, not copy — the badge shows its label (shared with
    // the mobile banner), never the raw value.
    expect(screen.getByText("Fumble")).toBeInTheDocument();
    expect(screen.queryByText("fumble")).not.toBeInTheDocument();
  });

  it("prefers the plugin's own renderer for a kind that has one, and hands it the same description", () => {
    vi.mocked(describeRoll).mockReturnValue({
      kind: "lanternfall:skillCheck",
      metadata: { skillName: "Keen Eyes" },
      description: { summary: "Keen Eyes", tier: "success", detail: "65%" },
    });
    (DICE_LOG_COMPONENTS as Record<string, unknown>)["lanternfall:skillCheck"] =
      ({
        roll,
        description,
      }: {
        roll: { metadata: { skillName: string } };
        description: { summary: string; tier: string | null };
      }) => (
        <p>
          plugin row: {roll.metadata.skillName} / {description.tier}
        </p>
      );

    render(<RollLabel roll={ROLL} />);

    expect(
      screen.getByText("plugin row: Keen Eyes / success"),
    ).toBeInTheDocument();
  });
});
