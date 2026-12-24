import { describe, expect, it } from "vitest";

import { hasIssuedTokenShape, issueCredentialToken } from "./credentialToken";

describe("hasIssuedTokenShape", () => {
  it("accepts every token issueCredentialToken mints", () => {
    for (let i = 0; i < 50; i++) {
      expect(
        hasIssuedTokenShape(issueCredentialToken("sfp_").token, "sfp_"),
      ).toBe(true);
    }
  });

  it.each([
    ["the wrong prefix", "sfo_" + "a".repeat(43)],
    ["a short secret", "sfp_" + "a".repeat(42)],
    ["a long secret", "sfp_" + "a".repeat(44)],
    ["characters outside base64url", "sfp_" + "a".repeat(42) + "="],
    ["a bare prefix", "sfp_"],
  ])("refuses %s", (_label, value) => {
    expect(hasIssuedTokenShape(value, "sfp_")).toBe(false);
  });
});
