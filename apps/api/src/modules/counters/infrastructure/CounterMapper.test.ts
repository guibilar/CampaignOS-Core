import { describe, expect, it } from "vitest";
import { Counter } from "@campaignos/domain";
import { CounterMapper } from "./CounterMapper";
import type { PrismaCounterWithSteps } from "./CounterMapper";

const record: PrismaCounterWithSteps = {
  id: "11111111-1111-1111-1111-111111111111",
  campaignId: "campaign-1",
  name: "Doom of Harrow",
  description: "When it fills, the gate opens.",
  filled: 2,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-02T00:00:00Z"),
  steps: [
    { id: "s1", counterId: "c1", index: 1, description: null },
    { id: "s2", counterId: "c1", index: 2, description: "Strange dreams" },
    { id: "s3", counterId: "c1", index: 3, description: null },
  ],
};

describe("CounterMapper.toDomain", () => {
  it("rehydrates the aggregate with its steps", () => {
    const counter = CounterMapper.toDomain(record);

    expect(counter.Id.toString()).toBe(record.id);
    expect(counter.Name).toBe("Doom of Harrow");
    expect(counter.Description).toBe("When it fills, the gate opens.");
    expect(counter.Filled).toBe(2);
    expect(counter.StepCount).toBe(3);
    expect(counter.CurrentStepDescription).toBe("Strange dreams");
  });

  it("orders steps by index regardless of how the rows arrive", () => {
    const counter = CounterMapper.toDomain({
      ...record,
      steps: [...record.steps].reverse(),
    });

    expect(counter.Steps.map((step) => step.Index)).toEqual([1, 2, 3]);
    expect(counter.Steps[1].Description).toBe("Strange dreams");
  });
});

describe("CounterMapper.toPersistence", () => {
  it("round-trips through the domain unchanged", () => {
    const counter = CounterMapper.toDomain(record);

    expect(CounterMapper.toPersistence(counter)).toEqual({
      id: record.id,
      campaignId: "campaign-1",
      name: "Doom of Harrow",
      description: "When it fills, the gate opens.",
      filled: 2,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  });

  it("flattens the steps onto their counter id", () => {
    const counter = Counter.create({
      campaignId: "campaign-1",
      name: "Charges",
      stepCount: 2,
      steps: [{ index: 2, description: "Spent" }],
    });

    expect(CounterMapper.stepsToPersistence(counter)).toEqual([
      { counterId: counter.Id.toString(), index: 1, description: null },
      { counterId: counter.Id.toString(), index: 2, description: "Spent" },
    ]);
  });
});
