import { describe, expect, it } from "vitest";
import { Id } from "./Id";
import { ValidationError } from "./errors/ValidationError";

describe("Id", () => {
  it("creates a unique value each time", () => {
    const a = Id.create<"Test">();
    const b = Id.create<"Test">();

    expect(a.toString()).not.toBe(b.toString());
  });

  it("round-trips through fromString", () => {
    const original = Id.create<"Test">();

    const restored = Id.fromString<"Test">(original.toString());

    expect(restored.equals(original)).toBe(true);
  });

  it("rejects an empty string", () => {
    expect(() => Id.fromString<"Test">("")).toThrow("Id cannot be empty.");
  });

  it("rejects a whitespace-only string", () => {
    expect(() => Id.fromString<"Test">("   ")).toThrow("Id cannot be empty.");
  });

  // Not merely "it throws": the class is what decides whether a malformed
  // client id comes back as BAD_USER_INPUT or as an opaque 500, since
  // graphql/errors.ts maps by instanceof and re-throws the rest.
  it("rejects with a ValidationError, so the transport can map it", () => {
    expect(() => Id.fromString<"Test">("")).toThrow(ValidationError);
  });

  it("rejects a NUL character or an absurd length", () => {
    expect(() => Id.fromString<"Test">("a\u0000b")).toThrow(ValidationError);
    expect(() => Id.fromString<"Test">("a".repeat(513))).toThrow(
      ValidationError,
    );
    expect(Id.fromString<"Test">("a".repeat(512)).toString()).toHaveLength(512);
  });

  it("treats different values as not equal", () => {
    const a = Id.fromString<"Test">("aaa");
    const b = Id.fromString<"Test">("bbb");

    expect(a.equals(b)).toBe(false);
  });
});
