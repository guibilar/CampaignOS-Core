import { describe, expect, it } from "vitest";
import { CounterStep } from "./CounterStep";
import { ValidationError } from "../shared";

describe("CounterStep", () => {
  it("keeps its 1-based index and trimmed description", () => {
    const step = CounterStep.create({
      index: 3,
      description: "  Raiders mobilize  ",
    });

    expect(step.Index).toBe(3);
    expect(step.Description).toBe("Raiders mobilize");
  });

  it("treats a blank or missing description as none", () => {
    expect(CounterStep.create({ index: 1 }).Description).toBeNull();
    expect(
      CounterStep.create({ index: 1, description: "  " }).Description,
    ).toBeNull();
    expect(
      CounterStep.create({ index: 1, description: null }).Description,
    ).toBeNull();
  });

  it.each([0, -2, 1.5])("rejects an index of %s", (index) => {
    expect(() => CounterStep.create({ index })).toThrow(ValidationError);
  });

  it("rejects a description over 200 characters", () => {
    expect(() =>
      CounterStep.create({ index: 1, description: "a".repeat(201) }),
    ).toThrow(ValidationError);
  });

  it("renumbers onto a new index, keeping its text", () => {
    const step = CounterStep.create({ index: 2, description: "Noticed" });

    expect(step.withIndex(5).Index).toBe(5);
    expect(step.withIndex(5).Description).toBe("Noticed");
  });
});
