import { describe, expect, it } from "vitest";
import { isExpiredAt } from "./expiry";

describe("isExpiredAt", () => {
  const expiresAt = new Date("2026-08-04T12:00:00.000Z");

  it("is false one millisecond before the expiry instant", () => {
    expect(isExpiredAt(expiresAt, new Date(expiresAt.getTime() - 1))).toBe(
      false,
    );
  });

  it("is true AT the expiry instant", () => {
    expect(isExpiredAt(expiresAt, new Date(expiresAt.getTime()))).toBe(true);
  });

  it("is true after the expiry instant", () => {
    expect(isExpiredAt(expiresAt, new Date(expiresAt.getTime() + 1))).toBe(
      true,
    );
  });
});
