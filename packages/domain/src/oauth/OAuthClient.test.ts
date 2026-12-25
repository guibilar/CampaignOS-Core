import { describe, expect, it } from "vitest";

import { ValidationError } from "../shared";
import { OAuthClient, isAllowedRedirectUri } from "./OAuthClient";

function client(redirectUris: string[] = ["https://app.example/callback"]) {
  return OAuthClient.create({ clientName: "Some AI client", redirectUris });
}

describe("redirect URI validation", () => {
  it("accepts https anywhere", () => {
    expect(isAllowedRedirectUri("https://app.example/callback")).toBe(true);
    expect(isAllowedRedirectUri("https://app.example:8443/cb?x=1")).toBe(true);
  });

  it("accepts loopback http, which is how a native client is redirected", () => {
    expect(isAllowedRedirectUri("http://127.0.0.1:49152/callback")).toBe(true);
    expect(isAllowedRedirectUri("http://localhost:3000/cb")).toBe(true);
    expect(isAllowedRedirectUri("http://[::1]:49152/callback")).toBe(true);
    expect(isAllowedRedirectUri("http://[::2]:49152/callback")).toBe(false);
  });

  it("accepts a private-use scheme, which is how an app is handed one", () => {
    expect(isAllowedRedirectUri("com.example.app:/oauth")).toBe(true);
  });

  it("refuses plain http to anywhere else", () => {
    // The authorization code would cross the network in the clear, which is
    // the thing this whole flow exists to avoid.
    expect(isAllowedRedirectUri("http://app.example/callback")).toBe(false);
    expect(isAllowedRedirectUri("http://192.168.1.10/cb")).toBe(false);
  });

  it("refuses a URI carrying a fragment", () => {
    // RFC 6749 forbids it: the authorization response appends its own, so a
    // stored fragment is either dropped or corrupts the response.
    expect(isAllowedRedirectUri("https://app.example/cb#part")).toBe(false);
  });

  it("refuses something that is not a URI at all", () => {
    expect(isAllowedRedirectUri("not a uri")).toBe(false);
    expect(isAllowedRedirectUri("")).toBe(false);
  });
});

describe("registering a client", () => {
  it("keeps the name and the redirect URIs", () => {
    const registered = client(["https://a.example/cb", "https://b.example/cb"]);

    expect(registered.ClientName).toBe("Some AI client");
    expect(registered.RedirectUris).toEqual([
      "https://a.example/cb",
      "https://b.example/cb",
    ]);
  });

  it("dedupes repeated redirect URIs", () => {
    const registered = client(["https://a.example/cb", "https://a.example/cb"]);

    expect(registered.RedirectUris).toHaveLength(1);
  });

  it("requires a name and at least one redirect URI", () => {
    expect(() => client([])).toThrow(ValidationError);
    expect(() =>
      OAuthClient.create({
        clientName: "   ",
        redirectUris: ["https://a.example/cb"],
      }),
    ).toThrow(ValidationError);
  });

  it("refuses a registration containing any unusable redirect URI", () => {
    // All-or-nothing rather than filtering: silently dropping one would leave
    // a client that works in testing and fails in production for no visible
    // reason.
    expect(() =>
      client(["https://a.example/cb", "http://evil.example/cb"]),
    ).toThrow(/not a usable redirect URI/);
  });

  it("caps how many a single registration may claim", () => {
    const many = Array.from(
      { length: 11 },
      (_, index) => `https://a.example/cb${index}`,
    );

    expect(() => client(many)).toThrow(ValidationError);
  });
});

describe("allowsRedirectUri", () => {
  it("matches exactly and nothing else", () => {
    // Every loosening of this check is an open redirect. A prefix match would
    // accept the .attacker.com case below; an origin match would accept any
    // path on the host, including one that forwards the code onward.
    const registered = client(["https://app.example/cb"]);

    expect(registered.allowsRedirectUri("https://app.example/cb")).toBe(true);
    expect(
      registered.allowsRedirectUri("https://app.example/cb.attacker.com"),
    ).toBe(false);
    expect(registered.allowsRedirectUri("https://app.example/cb/sub")).toBe(
      false,
    );
    expect(registered.allowsRedirectUri("https://app.example/other")).toBe(
      false,
    );
    expect(registered.allowsRedirectUri("https://app.example/cb?x=1")).toBe(
      false,
    );
  });
});
