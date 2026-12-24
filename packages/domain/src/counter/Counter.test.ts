import { describe, expect, it } from "vitest";
import { Counter } from "./Counter";
import { CounterStep } from "./CounterStep";
import { CounterId } from "./CounterId";
import { ValidationError } from "../shared";

function makeCounter(stepCount = 6): Counter {
  return Counter.create({
    campaignId: "campaign-1",
    name: "Doom of Harrow",
    stepCount,
    steps: [
      { index: 2, description: "Strange dreams begin" },
      { index: 5, description: "The gate cracks open" },
    ].filter((step) => step.index <= stepCount),
  });
}

describe("Counter.create", () => {
  it("starts empty with one step per requested segment", () => {
    const counter = makeCounter();

    expect(counter.StepCount).toBe(6);
    expect(counter.Filled).toBe(0);
    expect(counter.IsComplete).toBe(false);
    expect(counter.Steps.map((step) => step.Index)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("keeps the consequence written on each step and leaves the rest null", () => {
    const counter = makeCounter();

    expect(counter.Steps[1].Description).toBe("Strange dreams begin");
    expect(counter.Steps[4].Description).toBe("The gate cracks open");
    expect(counter.Steps[0].Description).toBeNull();
  });

  it("trims the name and treats a blank description as none", () => {
    const counter = Counter.create({
      campaignId: "campaign-1",
      name: "  Sheriff's suspicion  ",
      description: "   ",
      stepCount: 4,
    });

    expect(counter.Name).toBe("Sheriff's suspicion");
    expect(counter.Description).toBeNull();
  });

  it("rejects an empty name", () => {
    expect(() =>
      Counter.create({ campaignId: "campaign-1", name: "   ", stepCount: 4 }),
    ).toThrow(ValidationError);
  });

  it("rejects a name over 100 characters", () => {
    expect(() =>
      Counter.create({
        campaignId: "campaign-1",
        name: "a".repeat(101),
        stepCount: 4,
      }),
    ).toThrow(ValidationError);
  });

  it("rejects a description over 1000 characters", () => {
    expect(() =>
      Counter.create({
        campaignId: "campaign-1",
        name: "Doom",
        description: "a".repeat(1001),
        stepCount: 4,
      }),
    ).toThrow(ValidationError);
  });

  it.each([0, -1, 25, 2.5])("rejects a step count of %s", (stepCount) => {
    expect(() =>
      Counter.create({ campaignId: "campaign-1", name: "Doom", stepCount }),
    ).toThrow(ValidationError);
  });

  it.each([0, -1, 1.5])(
    "rejects a step description at index %s instead of dropping it",
    (index) => {
      expect(() =>
        Counter.create({
          campaignId: "campaign-1",
          name: "Doom",
          stepCount: 4,
          steps: [{ index, description: "lost" }],
        }),
      ).toThrow(ValidationError);
    },
  );

  it("rejects two descriptions for the same step instead of keeping the last", () => {
    expect(() =>
      Counter.create({
        campaignId: "campaign-1",
        name: "Doom",
        stepCount: 4,
        steps: [
          { index: 2, description: "first" },
          { index: 2, description: "second" },
        ],
      }),
    ).toThrow("listed more than once");
  });

  it("rejects a step description outside the counter's range", () => {
    expect(() =>
      Counter.create({
        campaignId: "campaign-1",
        name: "Doom",
        stepCount: 4,
        steps: [{ index: 9, description: "never reachable" }],
      }),
    ).toThrow(ValidationError);
  });
});

describe("Counter progress", () => {
  it("advances one step at a time", () => {
    const counter = makeCounter();

    counter.advance();
    counter.advance();

    expect(counter.Filled).toBe(2);
    expect(counter.CurrentStepDescription).toBe("Strange dreams begin");
  });

  it("clamps at the top instead of throwing", () => {
    const counter = makeCounter(2);

    counter.advance();
    counter.advance();
    counter.advance();

    expect(counter.Filled).toBe(2);
    expect(counter.IsComplete).toBe(true);
  });

  it("clamps at the bottom instead of throwing", () => {
    const counter = makeCounter(2);

    counter.regress();

    expect(counter.Filled).toBe(0);
  });

  it("regresses one step at a time", () => {
    const counter = makeCounter();
    counter.setProgress(3);

    counter.regress();

    expect(counter.Filled).toBe(2);
  });

  it("reports no current consequence while empty", () => {
    expect(makeCounter().CurrentStepDescription).toBeNull();
  });

  it("reports null for a filled step with no consequence of its own", () => {
    const counter = makeCounter();
    counter.setProgress(1);

    expect(counter.CurrentStepDescription).toBeNull();
  });

  it("sets an explicit progress value", () => {
    const counter = makeCounter();

    counter.setProgress(5);

    expect(counter.Filled).toBe(5);
    expect(counter.CurrentStepDescription).toBe("The gate cracks open");
  });

  it.each([-1, 7, 1.5])("rejects setProgress(%s)", (filled) => {
    expect(() => makeCounter().setProgress(filled)).toThrow(ValidationError);
  });

  it("resets to empty", () => {
    const counter = makeCounter();
    counter.setProgress(4);

    counter.reset();

    expect(counter.Filled).toBe(0);
  });
});

describe("Counter.resizeSteps", () => {
  it("refuses step text for an index past the new step count", () => {
    const counter = makeCounter();

    expect(() =>
      counter.resizeSteps(counter.StepCount, [
        { index: 10, description: "Too far" },
      ]),
    ).toThrow(ValidationError);
  });

  it("refuses step text for index 0 on resize", () => {
    const counter = makeCounter();

    expect(() =>
      counter.resizeSteps(counter.StepCount, [{ index: 0, description: "x" }]),
    ).toThrow(ValidationError);
  });

  it("keeps each surviving step's consequence when growing", () => {
    const counter = makeCounter();

    counter.resizeSteps(8);

    expect(counter.StepCount).toBe(8);
    expect(counter.Steps[1].Description).toBe("Strange dreams begin");
    expect(counter.Steps[4].Description).toBe("The gate cracks open");
    expect(counter.Steps[7].Description).toBeNull();
  });

  it("clamps progress down when shrinking below it", () => {
    const counter = makeCounter();
    counter.setProgress(6);

    counter.resizeSteps(4);

    expect(counter.StepCount).toBe(4);
    expect(counter.Filled).toBe(4);
    expect(counter.Steps[1].Description).toBe("Strange dreams begin");
  });

  it("leaves progress alone when it still fits", () => {
    const counter = makeCounter();
    counter.setProgress(2);

    counter.resizeSteps(4);

    expect(counter.Filled).toBe(2);
  });

  it("overrides only the steps it names", () => {
    const counter = makeCounter();

    counter.resizeSteps(6, [
      { index: 2, description: "Rewritten" },
      { index: 3, description: null },
    ]);

    expect(counter.Steps[1].Description).toBe("Rewritten");
    expect(counter.Steps[2].Description).toBeNull();
    expect(counter.Steps[4].Description).toBe("The gate cracks open");
  });

  it.each([0, 25])("rejects resizing to %s steps", (stepCount) => {
    expect(() => makeCounter().resizeSteps(stepCount)).toThrow(ValidationError);
  });
});

describe("Counter edits", () => {
  it("renames and re-describes", () => {
    const counter = makeCounter();

    counter.rename("  The Long Night  ");
    counter.changeDescription("When it fills, Harrow falls.");

    expect(counter.Name).toBe("The Long Night");
    expect(counter.Description).toBe("When it fills, Harrow falls.");
  });

  it("rejects renaming to blank", () => {
    expect(() => makeCounter().rename("   ")).toThrow(ValidationError);
  });

  it("clears the description", () => {
    const counter = makeCounter();
    counter.changeDescription("something");

    counter.changeDescription(null);

    expect(counter.Description).toBeNull();
  });
});

describe("Counter.rehydrate", () => {
  const persisted = {
    id: CounterId.create(),
    campaignId: "campaign-1",
    name: "Doom",
    description: null,
    filled: 1,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-02"),
  };

  it("restores a persisted counter as-is", () => {
    const counter = Counter.rehydrate({
      ...persisted,
      steps: [
        CounterStep.create({ index: 1 }),
        CounterStep.create({ index: 2, description: "Noticed" }),
      ],
    });

    expect(counter.Filled).toBe(1);
    expect(counter.StepCount).toBe(2);
    expect(counter.CreatedAt).toEqual(new Date("2026-01-01"));
  });

  it("rejects steps that aren't numbered contiguously from 1", () => {
    expect(() =>
      Counter.rehydrate({
        ...persisted,
        steps: [
          CounterStep.create({ index: 1 }),
          CounterStep.create({ index: 3 }),
        ],
      }),
    ).toThrow(ValidationError);
  });

  it("rejects progress beyond the persisted step count", () => {
    expect(() =>
      Counter.rehydrate({
        ...persisted,
        filled: 5,
        steps: [CounterStep.create({ index: 1 })],
      }),
    ).toThrow(ValidationError);
  });
});

describe("Counter visibility", () => {
  /**
   * False, where CampaignTimer defaults its own `visibleToPlayers` to true.
   * The disagreement is deliberate: a timer is furniture the table is meant to
   * watch, while every counter in existence was written on the understanding
   * that only the Storyteller would see it. Defaulting the other way would
   * publish each campaign's secrets on deploy.
   */
  it("is hidden from players by default", () => {
    expect(
      Counter.create({
        campaignId: "campaign-1",
        name: "Doom",
        stepCount: 6,
      }).VisibleToPlayers,
    ).toBe(false);
  });

  it("can be created already revealed", () => {
    expect(
      Counter.create({
        campaignId: "campaign-1",
        name: "Doom",
        stepCount: 6,
        visibleToPlayers: true,
      }).VisibleToPlayers,
    ).toBe(true);
  });

  it("is revealed and hidden again through the aggregate", () => {
    const counter = Counter.create({
      campaignId: "campaign-1",
      name: "Doom",
      stepCount: 6,
    });

    counter.setVisibleToPlayers(true);
    expect(counter.VisibleToPlayers).toBe(true);

    counter.setVisibleToPlayers(false);
    expect(counter.VisibleToPlayers).toBe(false);
  });

  // Revealing is an edit like any other, so it moves updatedAt — a client
  // that reconciles on it would otherwise miss the one change that alters who
  // can see the counter at all.
  it("touches updatedAt when the reveal changes", () => {
    const counter = Counter.create({
      campaignId: "campaign-1",
      name: "Doom",
      stepCount: 6,
    });
    const before = counter.UpdatedAt;

    counter.setVisibleToPlayers(true);

    expect(counter.UpdatedAt.getTime()).toBeGreaterThanOrEqual(
      before.getTime(),
    );
  });

  // The reveal says nothing about the prep. Ticking a revealed clock still
  // carries its consequence on the aggregate; dropping it is the read
  // boundary's job, per viewer.
  it("keeps its step consequences when revealed", () => {
    const counter = Counter.create({
      campaignId: "campaign-1",
      name: "Doom",
      stepCount: 6,
      visibleToPlayers: true,
      steps: [{ index: 6, description: "The gate opens." }],
    });

    counter.setProgress(6);

    expect(counter.CurrentStepDescription).toBe("The gate opens.");
  });
});
