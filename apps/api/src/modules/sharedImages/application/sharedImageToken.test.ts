import jwt from "jsonwebtoken";
import { describe, expect, it } from "vitest";

import { JWT_SECRET } from "../../../config/env";
import {
  SHARED_IMAGE_TOKEN_TTL_SECONDS,
  signSharedImageToken,
  verifySharedImageToken,
} from "./sharedImageToken";

describe("sharedImageToken", () => {
  const grant = {
    path: "/uploads/entity-1/portrait.png",
    campaignId: "campaign-1",
  };

  it("round-trips a grant", () => {
    expect(verifySharedImageToken(signSharedImageToken(grant))).toEqual(grant);
  });

  it("mints a URL-safe opaque string, not the path", () => {
    const token = signSharedImageToken(grant);

    expect(token).not.toContain("entity-1");
    expect(token).toBe(encodeURIComponent(token));
  });

  // The reason the token is encrypted rather than signed. A signed JWT keeps
  // its payload as base64url JSON, so a player holding the URL could decode
  // it and read the owner id the share exists to withhold.
  it("does not reveal the path or campaign to whoever decodes it", () => {
    const token = signSharedImageToken(grant);
    const decodedSegments = token
      .split(".")
      .map((segment) => Buffer.from(segment, "base64url").toString("latin1"))
      .join("");

    expect(decodedSegments).not.toContain("entity-1");
    expect(decodedSegments).not.toContain("campaign-1");
    expect(decodedSegments).not.toContain("uploads");
  });

  it("rejects a tampered token", () => {
    const raw = Buffer.from(signSharedImageToken(grant), "base64url");
    raw[20] = raw[20]! ^ 0xff;

    expect(verifySharedImageToken(raw.toString("base64url"))).toBe(null);
  });

  // Session JWTs are signed with the same secret; one must never be read as
  // a grant naming a path.
  it("rejects a session-shaped token signed with the same secret", () => {
    const session = jwt.sign(
      { sub: "user-1", typ: "shared-image", ...grant },
      JWT_SECRET,
      { algorithm: "HS256", expiresIn: 3600 },
    );

    expect(verifySharedImageToken(session)).toBe(null);
  });

  it("rejects an expired token", () => {
    const issuedAt = Date.now();
    const token = signSharedImageToken(grant, issuedAt);

    expect(
      verifySharedImageToken(
        token,
        issuedAt + SHARED_IMAGE_TOKEN_TTL_SECONDS * 1000 - 1,
      ),
    ).toEqual(grant);
    expect(
      verifySharedImageToken(
        token,
        issuedAt + SHARED_IMAGE_TOKEN_TTL_SECONDS * 1000,
      ),
    ).toBe(null);
  });

  it("gives two shares of the same file different tokens", () => {
    expect(signSharedImageToken(grant)).not.toBe(signSharedImageToken(grant));
  });

  it("rejects nonsense", () => {
    expect(verifySharedImageToken("")).toBe(null);
    expect(verifySharedImageToken("not-a-token")).toBe(null);
  });
});
