import { describe, expect, it } from "vitest";
import {
  EntityFieldSchema,
  validateEntityFieldSchema,
  validateEntityFieldValue,
} from "./EntityFieldSchema";

describe("validateEntityFieldValue", () => {
  it("accepts null for an optional field", () => {
    const schema: EntityFieldSchema = {
      key: "nickname",
      label: "Nickname",
      type: "string",
    };
    expect(() => validateEntityFieldValue(schema, null)).not.toThrow();
  });

  it("rejects null for a required field", () => {
    const schema: EntityFieldSchema = {
      key: "guild",
      label: "Guild",
      type: "string",
      required: true,
    };
    expect(() => validateEntityFieldValue(schema, null)).toThrow("is required");
  });

  it("enforces number bounds", () => {
    const schema: EntityFieldSchema = {
      key: "generation",
      label: "Generation",
      type: "number",
      min: 4,
      max: 16,
    };
    expect(() => validateEntityFieldValue(schema, 3)).toThrow(">= 4");
    expect(() => validateEntityFieldValue(schema, 17)).toThrow("<= 16");
    expect(() => validateEntityFieldValue(schema, 10)).not.toThrow();
  });

  it("enforces string maxLength", () => {
    const schema: EntityFieldSchema = {
      key: "notes",
      label: "Notes",
      type: "text",
      maxLength: 5,
    };
    expect(() => validateEntityFieldValue(schema, "toolong")).toThrow(
      "5 characters",
    );
    expect(() => validateEntityFieldValue(schema, "ok")).not.toThrow();
  });

  it("enforces enum membership", () => {
    const schema: EntityFieldSchema = {
      key: "guild",
      label: "Guild",
      type: "enum",
      options: ["Smith", "Weaver"],
    };
    expect(() => validateEntityFieldValue(schema, "Banker")).toThrow(
      "must be one of",
    );
    expect(() => validateEntityFieldValue(schema, "Smith")).not.toThrow();
  });

  it("rejects a value of the wrong JS type", () => {
    const schema: EntityFieldSchema = {
      key: "humanity",
      label: "Humanity",
      type: "number",
    };
    // @ts-expect-error - deliberately wrong runtime type
    expect(() => validateEntityFieldValue(schema, "10")).toThrow(
      "must be a number",
    );
  });

  it("rejects Infinity, which a Json column would store as null", () => {
    const schema: EntityFieldSchema = {
      key: "humanity",
      label: "Humanity",
      type: "number",
    };
    expect(() =>
      validateEntityFieldValue(schema, JSON.parse("1e400") as number),
    ).toThrow("must be a number");
    expect(() =>
      validateEntityFieldValue(schema, Number.NEGATIVE_INFINITY),
    ).toThrow("must be a number");
  });
});

describe("validateEntityFieldSchema", () => {
  it("rejects min/max on a non-number field", () => {
    expect(() =>
      validateEntityFieldSchema({
        key: "x",
        label: "X",
        type: "string",
        max: 3,
      }),
    ).toThrow("only apply to 'number'");
  });

  it("rejects maxLength on a non-text field", () => {
    expect(() =>
      validateEntityFieldSchema({
        key: "x",
        label: "X",
        type: "number",
        maxLength: 3,
      }),
    ).toThrow("only applies to 'string' and 'text'");
  });

  it("accepts maxLength on a text field and bounds on a number field", () => {
    expect(() =>
      validateEntityFieldSchema({
        key: "x",
        label: "X",
        type: "text",
        maxLength: 3,
      }),
    ).not.toThrow();
    expect(() =>
      validateEntityFieldSchema({
        key: "y",
        label: "Y",
        type: "number",
        min: 0,
        max: 3,
      }),
    ).not.toThrow();
  });

  // An unknown type falls through validateEntityFieldValue's switch, so the
  // field would accept anything at all.
  it("rejects an unknown field type", () => {
    expect(() =>
      validateEntityFieldSchema({
        key: "x",
        label: "X",
        type: "numbr" as never,
      }),
    ).toThrow("unknown type");
  });

  it("rejects a number field no value could satisfy", () => {
    expect(() =>
      validateEntityFieldSchema({
        key: "x",
        label: "X",
        type: "number",
        min: 10,
        max: 1,
      }),
    ).toThrow("min 10 above max 1");
  });

  it.each(["constructor", "toString", "__proto__", "hasOwnProperty"])(
    "rejects the reserved key %s",
    (key) => {
      expect(() =>
        validateEntityFieldSchema({ key, label: "X", type: "string" }),
      ).toThrow("reserved");
    },
  );

  it.each([
    ["min", { min: Number.NaN }],
    ["max", { max: Number.POSITIVE_INFINITY }],
  ])("rejects a non-finite %s", (name, bound) => {
    expect(() =>
      validateEntityFieldSchema({
        key: "x",
        label: "X",
        type: "number",
        ...bound,
      }),
    ).toThrow(`non-finite ${name}`);
  });

  it.each([-1, 2.5, Number.NaN])("rejects maxLength %s", (maxLength) => {
    expect(() =>
      validateEntityFieldSchema({
        key: "x",
        label: "X",
        type: "string",
        maxLength,
      }),
    ).toThrow("non-negative integer");
  });

  it("rejects duplicate enum options", () => {
    expect(() =>
      validateEntityFieldSchema({
        key: "x",
        label: "X",
        type: "enum",
        options: ["a", "b", "a"],
      }),
    ).toThrow("option 'a' more than once");
  });

  it("rejects a non-string enum option", () => {
    expect(() =>
      validateEntityFieldSchema({
        key: "x",
        label: "X",
        type: "enum",
        options: ["a", 2 as never],
      }),
    ).toThrow("non-string option");
  });

  it.each(["number", "boolean"] as const)(
    "rejects options on a %s field",
    (type) => {
      expect(() =>
        validateEntityFieldSchema({
          key: "x",
          label: "X",
          type,
          options: ["a"],
        }),
      ).toThrow("cannot use");
    },
  );

  it("accepts options on a string field as suggestions", () => {
    expect(() =>
      validateEntityFieldSchema({
        key: "x",
        label: "X",
        type: "string",
        options: ["a", "b"],
      }),
    ).not.toThrow();
  });

  it("accepts a well-formed number field", () => {
    expect(() =>
      validateEntityFieldSchema({
        key: "x",
        label: "X",
        type: "number",
        min: 1,
        max: 1,
      }),
    ).not.toThrow();
  });
});
