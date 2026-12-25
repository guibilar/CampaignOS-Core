import { describe, expect, it } from "vitest";
import { ValidationError } from "@campaignos/domain";

import { assertNoNullFields } from "./nullableInput";

describe("assertNoNullFields", () => {
  it("names every null field, and leaves omitted ones alone", () => {
    expect(() =>
      assertNoNullFields({ name: null, lat: null, lng: undefined }, [
        "name",
        "lat",
        "lng",
      ]),
    ).toThrow(
      new ValidationError(
        "name, lat cannot be null — omit a field to leave it unchanged.",
      ),
    );
  });

  it("accepts empty values and a null it was not asked about", () => {
    expect(() =>
      assertNoNullFields({ name: "", description: null }, ["name"]),
    ).not.toThrow();
  });
});
