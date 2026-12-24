import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  LINK_TOKEN_TTL_MS,
  clearLinkToken,
  resolveLinkToken,
} from "./linkToken";

describe("resolveLinkToken", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("takes the token from the fragment and drops it from the address bar", () => {
    window.history.replaceState(null, "", "/reset-password?x=1#abc123");

    expect(resolveLinkToken("reset", undefined)).toBe("abc123");
    expect(window.location.hash).toBe("");
    expect(window.location.pathname + window.location.search).toBe(
      "/reset-password?x=1",
    );
  });

  it("prefers the fragment over a path token", () => {
    window.history.replaceState(null, "", "/reset-password/old#new");

    expect(resolveLinkToken("reset", "old")).toBe("new");
  });

  it("still accepts a token in the path, for links sent before the change", () => {
    expect(resolveLinkToken("reset", "legacy")).toBe("legacy");
  });

  it("remembers a path token and drops it from the address bar", () => {
    window.history.replaceState(null, "", "/invites/old-tok?x=1");

    expect(resolveLinkToken("invite", "old-tok")).toBe("old-tok");
    expect(window.location.pathname + window.location.search).toBe(
      "/invites?x=1",
    );

    // The sign-in detour comes back to `/invites` with no token anywhere in
    // the URL; the remembered one is what lets the invite still work.
    expect(resolveLinkToken("invite", undefined)).toBe("old-tok");
  });

  it("leaves the address bar alone when the last segment isn't the token", () => {
    window.history.replaceState(null, "", "/invites/something-else");

    resolveLinkToken("invite", "old-tok");

    expect(window.location.pathname).toBe("/invites/something-else");
  });

  it("finds a remembered token again after the fragment is gone", () => {
    window.history.replaceState(null, "", "/invites#tok");
    resolveLinkToken("invite", undefined);

    expect(resolveLinkToken("invite", undefined)).toBe("tok");

    clearLinkToken("invite");
    expect(resolveLinkToken("invite", undefined)).toBeNull();
  });

  it("keeps kinds apart", () => {
    window.history.replaceState(null, "", "/invites#tok");
    resolveLinkToken("invite", undefined);

    expect(resolveLinkToken("reset", undefined)).toBeNull();
  });

  describe("expiry of a remembered token", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    function rememberAt(kind: "invite" | "reset", token: string, at: number) {
      vi.setSystemTime(at);
      window.history.replaceState(null, "", `/somewhere#${token}`);
      resolveLinkToken(kind, undefined);
    }

    it("keeps a non-invite token for 30 minutes, then drops it", () => {
      vi.useFakeTimers();
      const t0 = Date.UTC(2026, 0, 1);
      rememberAt("reset", "r-tok", t0);
      expect(LINK_TOKEN_TTL_MS.reset).toBe(30 * 60 * 1000);

      vi.setSystemTime(t0 + LINK_TOKEN_TTL_MS.reset);
      expect(resolveLinkToken("reset", undefined)).toBe("r-tok");

      vi.setSystemTime(t0 + LINK_TOKEN_TTL_MS.reset + 1);
      expect(resolveLinkToken("reset", undefined)).toBeNull();
      expect(
        window.sessionStorage.getItem("campaignos:linkToken:reset"),
      ).toBeNull();
    });

    it("keeps an invite token longer, for a detour through registration", () => {
      vi.useFakeTimers();
      const t0 = Date.UTC(2026, 0, 1);
      rememberAt("invite", "i-tok", t0);
      expect(LINK_TOKEN_TTL_MS.invite).toBe(2 * 60 * 60 * 1000);

      vi.setSystemTime(t0 + 90 * 60 * 1000);
      expect(resolveLinkToken("invite", undefined)).toBe("i-tok");

      vi.setSystemTime(t0 + LINK_TOKEN_TTL_MS.invite + 1);
      expect(resolveLinkToken("invite", undefined)).toBeNull();
    });

    it("drops a value with no timestamp, or one stamped in the future", () => {
      window.sessionStorage.setItem("campaignos:linkToken:reset", "bare");
      expect(resolveLinkToken("reset", undefined)).toBeNull();

      window.sessionStorage.setItem(
        "campaignos:linkToken:reset",
        JSON.stringify({ token: "t", storedAt: Date.now() + 60_000 }),
      );
      expect(resolveLinkToken("reset", undefined)).toBeNull();
    });

    it("re-stamps when the link itself is opened again", () => {
      vi.useFakeTimers();
      const t0 = Date.UTC(2026, 0, 1);
      rememberAt("reset", "r-tok", t0);
      rememberAt("reset", "r-tok", t0 + 25 * 60 * 1000);

      vi.setSystemTime(t0 + 50 * 60 * 1000);
      expect(resolveLinkToken("reset", undefined)).toBe("r-tok");
    });
  });
});
