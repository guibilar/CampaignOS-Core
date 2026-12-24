import { describe, expect, it } from "vitest";
import { ApiToken, MAX_NAME_LENGTH, MAX_TOKEN_CAMPAIGNS } from "./ApiToken";
import { ApiTokenId } from "./ApiTokenId";
import { ApiTokenScope } from "./ApiTokenScope";
import { UserId } from "../user";
import { ValidationError } from "../shared";

const validProps = {
  userId: UserId.create(),
  name: "Claude Desktop",
  tokenHash: "hash-1",
  scope: ApiTokenScope.READ_ONLY,
};

describe("ApiToken.create", () => {
  it("creates an unrestricted, unused, unrevoked token", () => {
    const token = ApiToken.create(validProps);

    expect(token.Name).toBe("Claude Desktop");
    expect(token.TokenHash).toBe("hash-1");
    expect(token.Scope).toBe(ApiTokenScope.READ_ONLY);
    expect(token.UserId.equals(validProps.userId)).toBe(true);
    expect(token.CampaignIds).toEqual([]);
    expect(token.ExpiresAt).toBeNull();
    expect(token.LastUsedAt).toBeNull();
    expect(token.RevokedAt).toBeNull();
  });

  it("trims the name", () => {
    expect(ApiToken.create({ ...validProps, name: "  laptop  " }).Name).toBe(
      "laptop",
    );
  });

  it.each(["", "   "])("rejects a blank name (%j)", (name) => {
    expect(() => ApiToken.create({ ...validProps, name })).toThrow(
      ValidationError,
    );
  });

  it("rejects a name over the length cap", () => {
    expect(() =>
      ApiToken.create({ ...validProps, name: "a".repeat(MAX_NAME_LENGTH + 1) }),
    ).toThrow(ValidationError);
  });

  it("rejects an expiry that is already in the past", () => {
    expect(() =>
      ApiToken.create({
        ...validProps,
        expiresAt: new Date(Date.now() - 1000),
      }),
    ).toThrow(ValidationError);
  });

  it("caps the campaign restriction list after deduping", () => {
    const ids = Array.from({ length: MAX_TOKEN_CAMPAIGNS }, (_, i) => `c-${i}`);

    expect(
      ApiToken.create({ ...validProps, campaignIds: [...ids, ...ids] })
        .CampaignIds,
    ).toHaveLength(MAX_TOKEN_CAMPAIGNS);
    expect(() =>
      ApiToken.create({ ...validProps, campaignIds: [...ids, "one-more"] }),
    ).toThrow(ValidationError);
    expect(() =>
      ApiToken.create({ ...validProps, campaignIds: ["  "] }),
    ).toThrow(ValidationError);
  });

  it("dedupes campaignIds and does not alias the caller's array", () => {
    const campaignIds = ["a", "b", "a"];
    const token = ApiToken.create({ ...validProps, campaignIds });

    expect(token.CampaignIds).toEqual(["a", "b"]);

    campaignIds.push("c");
    expect(token.CampaignIds).toEqual(["a", "b"]);
  });
});

describe("ApiToken.rehydrate", () => {
  it("preserves id and timestamps", () => {
    const id = ApiTokenId.create();
    const createdAt = new Date("2024-01-01T00:00:00Z");
    const updatedAt = new Date("2024-02-01T00:00:00Z");

    const token = ApiToken.rehydrate({
      id,
      ...validProps,
      campaignIds: ["campaign-1"],
      expiresAt: null,
      lastUsedAt: updatedAt,
      revokedAt: null,
      createdAt,
      updatedAt,
    });

    expect(token.Id.equals(id)).toBe(true);
    expect(token.CampaignIds).toEqual(["campaign-1"]);
    expect(token.LastUsedAt).toBe(updatedAt);
    expect(token.CreatedAt).toBe(createdAt);
    expect(token.UpdatedAt).toBe(updatedAt);
  });
});

describe("isUsable", () => {
  it("is true for a fresh token with no expiry", () => {
    expect(ApiToken.create(validProps).isUsable()).toBe(true);
  });

  it("is false once revoked", () => {
    const token = ApiToken.create(validProps);
    token.revoke();

    expect(token.isRevoked()).toBe(true);
    expect(token.isUsable()).toBe(false);
  });

  it("is false at and after the expiry instant", () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const token = ApiToken.create({ ...validProps, expiresAt });

    expect(token.isUsable(new Date(expiresAt.getTime() - 1))).toBe(true);
    // Boundary: the expiry instant itself is already expired, not the last
    // usable moment.
    expect(token.isUsable(expiresAt)).toBe(false);
    expect(token.isUsable(new Date(expiresAt.getTime() + 1))).toBe(false);
  });

  it("stays usable forever when expiresAt is null", () => {
    const token = ApiToken.create(validProps);

    expect(token.isUsable(new Date("2999-01-01T00:00:00Z"))).toBe(true);
  });
});

describe("revoke", () => {
  it("is idempotent and keeps the original revocation instant", () => {
    const token = ApiToken.create(validProps);

    token.revoke();
    const first = token.RevokedAt;
    token.revoke();

    expect(token.RevokedAt).toBe(first);
  });
});

describe("allowsMutations", () => {
  it.each([
    [ApiTokenScope.READ_ONLY, false],
    [ApiTokenScope.READ_WRITE, true],
  ])("%s -> %s", (scope, expected) => {
    expect(ApiToken.create({ ...validProps, scope }).allowsMutations()).toBe(
      expected,
    );
  });
});

describe("allowsCampaign", () => {
  it("allows any campaign when unrestricted", () => {
    const token = ApiToken.create(validProps);

    expect(token.allowsCampaign("anything")).toBe(true);
  });

  it("allows only the listed campaigns when restricted", () => {
    const token = ApiToken.create({
      ...validProps,
      campaignIds: ["campaign-1", "campaign-2"],
    });

    expect(token.allowsCampaign("campaign-1")).toBe(true);
    expect(token.allowsCampaign("campaign-2")).toBe(true);
    expect(token.allowsCampaign("campaign-3")).toBe(false);
  });
});

describe("markUsed", () => {
  it("records the instant it was used", () => {
    const token = ApiToken.create(validProps);
    const usedAt = new Date("2024-06-01T00:00:00Z");

    token.markUsed(usedAt);

    expect(token.LastUsedAt).toBe(usedAt);
  });
});
