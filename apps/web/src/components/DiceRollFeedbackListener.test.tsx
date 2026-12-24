import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSubscription } from "urql";

import { DiceRollFeedbackListener } from "./DiceRollFeedbackListener";
import { OnCampaignDiceRolledDocument } from "../gql/graphql";
import { playDiceRollHaptic } from "../lib/diceRollHaptics";
import { playDiceRollSound } from "../lib/diceRollSound";
import { describeRoll } from "../lib/pluginUI";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useSubscription: vi.fn() };
});

vi.mock("../lib/diceRollSound", () => ({
  playDiceRollSound: vi.fn(),
}));

vi.mock("../lib/diceRollHaptics", () => ({
  playDiceRollHaptic: vi.fn(),
}));

vi.mock("../lib/pluginUI", () => ({
  describeRoll: vi.fn(),
}));

const ROLL_PAYLOAD = { id: "roll-1", total: 12 };
const CLASSIFIED_ROLL = {
  id: "roll-2",
  total: 4,
  entity: { type: "Wayfarer" },
};

type RollPayload = typeof ROLL_PAYLOAD | typeof CLASSIFIED_ROLL;

function setupSubscription(roll: RollPayload | undefined = undefined) {
  vi.mocked(useSubscription).mockImplementation(((args: { query: unknown }) => {
    if (args.query === OnCampaignDiceRolledDocument) {
      return [
        {
          data: roll ? { campaignDiceRolled: roll } : undefined,
          fetching: false,
          stale: false,
        },
        vi.fn(),
      ];
    }
    throw new Error("Unexpected subscription in test");
  }) as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(describeRoll).mockReturnValue(null);
});

describe("DiceRollFeedbackListener", () => {
  it("renders nothing and fires no feedback when nothing has arrived yet", () => {
    setupSubscription(undefined);

    const { container } = render(
      <DiceRollFeedbackListener campaignId="camp-1" />,
    );

    expect(container).toBeEmptyDOMElement();
    expect(playDiceRollSound).not.toHaveBeenCalled();
    expect(playDiceRollHaptic).not.toHaveBeenCalled();
  });

  it("plays the sound for a delivered roll, regardless of who rolled it", () => {
    setupSubscription(ROLL_PAYLOAD);

    render(<DiceRollFeedbackListener campaignId="camp-1" />);

    expect(playDiceRollSound).toHaveBeenCalledTimes(1);
  });

  it("does not replay the sound on a re-render with the same payload reference", () => {
    setupSubscription(ROLL_PAYLOAD);

    const { rerender } = render(
      <DiceRollFeedbackListener campaignId="camp-1" />,
    );
    rerender(<DiceRollFeedbackListener campaignId="camp-1" />);

    expect(playDiceRollSound).toHaveBeenCalledTimes(1);
  });

  it("fires the haptic alongside the sound", () => {
    setupSubscription(ROLL_PAYLOAD);

    render(<DiceRollFeedbackListener campaignId="camp-1" />);

    expect(playDiceRollHaptic).toHaveBeenCalledTimes(1);
  });

  // The neutral case: a roll no plugin extension recognizes as a pass/fail
  // check still buzzes, it just doesn't claim an outcome.
  it("passes no tier for a roll with no plugin classification", () => {
    setupSubscription(ROLL_PAYLOAD);

    render(<DiceRollFeedbackListener campaignId="camp-1" />);

    expect(playDiceRollHaptic).toHaveBeenCalledWith(undefined);
  });

  it("passes the plugin's outcome tier when there is one", () => {
    vi.mocked(describeRoll).mockReturnValue({
      kind: "lanternfall:skillCheck",
      metadata: {},
      description: { tier: "fumble", summary: "Botched the roll" },
    });
    setupSubscription(CLASSIFIED_ROLL);

    render(<DiceRollFeedbackListener campaignId="camp-1" />);

    expect(describeRoll).toHaveBeenCalledWith(CLASSIFIED_ROLL, undefined);
    expect(playDiceRollHaptic).toHaveBeenCalledWith("fumble");
  });

  it("forwards the campaign's declared system when reading a roll", () => {
    setupSubscription(CLASSIFIED_ROLL);

    render(
      <DiceRollFeedbackListener campaignId="camp-1" systemId="lanternfall" />,
    );

    expect(describeRoll).toHaveBeenCalledWith(CLASSIFIED_ROLL, "lanternfall");
  });

  // Classifying inside the effect rather than off a render-derived value is
  // what makes this hold: a value computed during render would describe the
  // previous roll by the time the effect for this one runs.
  it("classifies the roll that just arrived, not the previous one", () => {
    vi.mocked(describeRoll).mockReturnValue({
      kind: "lanternfall:skillCheck",
      metadata: {},
      description: { tier: "critical", summary: "Critical success" },
    });
    setupSubscription(ROLL_PAYLOAD);

    const { rerender } = render(
      <DiceRollFeedbackListener campaignId="camp-1" />,
    );

    vi.mocked(describeRoll).mockReturnValue({
      kind: "lanternfall:skillCheck",
      metadata: {},
      description: { tier: "fumble", summary: "Botched the roll" },
    });
    setupSubscription(CLASSIFIED_ROLL);
    rerender(<DiceRollFeedbackListener campaignId="camp-1" />);

    expect(playDiceRollHaptic).toHaveBeenLastCalledWith("fumble");
  });
});
