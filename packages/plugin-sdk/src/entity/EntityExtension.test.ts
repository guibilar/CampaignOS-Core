import { describe, expect, it } from "vitest";
import { EntityCategory } from "@campaignos/domain";
import {
  EntityExtension,
  validateEntityExtension,
  validateImmutableFieldValues,
  validateStickyFieldValues,
} from "./EntityExtension";

const extension: EntityExtension = {
  entityType: "NPC",
  category: EntityCategory.CHARACTER,
  fields: [
    { key: "isMonster", label: "Monster", type: "boolean", createOnly: true },
    { key: "notes", label: "Notes", type: "text" },
  ],
};

describe("validateImmutableFieldValues", () => {
  it("accepts an unchanged createOnly value", () => {
    expect(() =>
      validateImmutableFieldValues(
        extension,
        { isMonster: true },
        { isMonster: true, notes: "edited" },
      ),
    ).not.toThrow();
  });

  it("accepts the first answer for a value that was never set", () => {
    expect(() =>
      validateImmutableFieldValues(extension, {}, { isMonster: false }),
    ).not.toThrow();
    expect(() =>
      validateImmutableFieldValues(
        extension,
        { isMonster: null },
        { isMonster: true },
      ),
    ).not.toThrow();
  });

  it("rejects a changed createOnly value", () => {
    expect(() =>
      validateImmutableFieldValues(
        extension,
        { isMonster: true },
        { isMonster: false },
      ),
    ).toThrow("cannot be changed");
  });

  it("rejects dropping a createOnly value back to unset", () => {
    expect(() =>
      validateImmutableFieldValues(extension, { isMonster: false }, {}),
    ).toThrow("cannot be changed");
  });

  it("ignores fields that are not createOnly", () => {
    expect(() =>
      validateImmutableFieldValues(
        extension,
        { notes: "before" },
        { notes: "after" },
      ),
    ).not.toThrow();
  });
});

describe("validateStickyFieldValues", () => {
  const sticky: EntityExtension = {
    entityType: "Sheet",
    category: EntityCategory.CHARACTER,
    fields: [
      { key: "stepDone", label: "Step done", type: "boolean", sticky: true },
      {
        key: "method",
        label: "Method",
        type: "enum",
        options: ["a", "b"],
        sticky: true,
      },
      { key: "notes", label: "Notes", type: "text" },
    ],
  };

  it("lets an unsettled value be set", () => {
    expect(() =>
      validateStickyFieldValues(sticky, {}, { stepDone: true, method: "a" }),
    ).not.toThrow();
    // A boolean left false is not settled yet.
    expect(() =>
      validateStickyFieldValues(
        sticky,
        { stepDone: false, method: null },
        { stepDone: true, method: "b" },
      ),
    ).not.toThrow();
  });

  it("accepts a settled value sent back unchanged", () => {
    expect(() =>
      validateStickyFieldValues(
        sticky,
        { stepDone: true, method: "a", notes: "x" },
        { stepDone: true, method: "a", notes: "y" },
      ),
    ).not.toThrow();
  });

  it("refuses winding a settled boolean back, to false or to unset", () => {
    expect(() =>
      validateStickyFieldValues(
        sticky,
        { stepDone: true },
        { stepDone: false },
      ),
    ).toThrow("only a storyteller can change it");
    expect(() =>
      validateStickyFieldValues(sticky, { stepDone: true }, {}),
    ).toThrow("only a storyteller can change it");
  });

  it("refuses changing or clearing a settled enum", () => {
    expect(() =>
      validateStickyFieldValues(sticky, { method: "a" }, { method: "b" }),
    ).toThrow("only a storyteller can change it");
    expect(() =>
      validateStickyFieldValues(sticky, { method: "a" }, { method: null }),
    ).toThrow("only a storyteller can change it");
  });

  it("ignores fields that are not sticky", () => {
    expect(() =>
      validateStickyFieldValues(sticky, { notes: "a" }, { notes: null }),
    ).not.toThrow();
  });
});

describe("validateEntityExtension", () => {
  it("accepts a well-formed extension", () => {
    expect(() => validateEntityExtension(extension)).not.toThrow();
  });

  it("rejects an untrimmed entityType", () => {
    expect(() =>
      validateEntityExtension({ ...extension, entityType: "NPC " }),
    ).toThrow("whitespace");
  });

  it("rejects an unknown category", () => {
    expect(() =>
      validateEntityExtension({
        ...extension,
        category: "CHARACTOR" as EntityCategory,
      }),
    ).toThrow("unknown category");
  });
});
