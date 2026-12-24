import { describe, expect, it, afterEach, vi } from "vitest";
import {
  authCookieName,
  clearedAuthCookies,
  parseCookie,
  readAuthCookie,
  serializeCookie,
} from "./cookies";

describe("serializeCookie", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("serializes name/value with the base security attributes", () => {
    vi.stubEnv("NODE_ENV", "test");

    expect(serializeCookie("token", "abc123")).toBe(
      "token=abc123; Path=/; HttpOnly; SameSite=Strict",
    );
  });

  it("includes Max-Age when provided", () => {
    vi.stubEnv("NODE_ENV", "test");

    expect(serializeCookie("token", "abc123", { maxAge: 3600 })).toBe(
      "token=abc123; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600",
    );
  });

  it("adds Secure in production", () => {
    vi.stubEnv("NODE_ENV", "production");

    expect(serializeCookie("token", "abc123")).toBe(
      "token=abc123; Path=/; HttpOnly; SameSite=Strict; Secure",
    );
  });
});

describe("parseCookie", () => {
  it("returns null when the header is null", () => {
    expect(parseCookie(null, "token")).toBeNull();
  });

  it("returns null when the named cookie is absent", () => {
    expect(parseCookie("other=value", "token")).toBeNull();
  });

  it("extracts the named cookie among several", () => {
    expect(parseCookie("a=1; token=abc123; b=2", "token")).toBe("abc123");
  });

  it("handles a value containing '='", () => {
    expect(parseCookie("token=abc.def=ghi", "token")).toBe("abc.def=ghi");
  });
});

describe("the session cookie's name", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // __Host- forces Secure, Path=/ and no Domain, so a sibling subdomain
  // cannot plant a session cookie of its own.
  it("is __Host-token in production and plain token over HTTP dev", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(authCookieName()).toBe("__Host-token");

    vi.stubEnv("NODE_ENV", "development");
    expect(authCookieName()).toBe("token");
  });

  it("ignores a plain token cookie in production, even listed first", () => {
    vi.stubEnv("NODE_ENV", "production");

    expect(readAuthCookie("token=planted; __Host-token=real")).toBe("real");
    expect(readAuthCookie("token=planted")).toBeNull();
  });

  it("reads plain token in dev", () => {
    vi.stubEnv("NODE_ENV", "development");

    expect(readAuthCookie("token=abc")).toBe("abc");
  });

  it("clears both names in production so a pre-rename cookie does not linger", () => {
    vi.stubEnv("NODE_ENV", "production");

    const cleared = clearedAuthCookies();
    expect(cleared).toHaveLength(2);
    expect(cleared[0]).toMatch(/^__Host-token=; Path=\/;.*Secure; Max-Age=0$/);
    expect(cleared[1]).toMatch(/^token=; .*Max-Age=0$/);
  });
});
