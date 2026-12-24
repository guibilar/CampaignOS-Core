import { describe, expect, it } from "vitest";

import { readPresentedCredential } from "./credential";

function present(
  authorization: string | null,
  cookieValue: string | null = null,
) {
  return readPresentedCredential({
    authorization,
    cookie: cookieValue ? `token=${cookieValue}` : null,
    parseCookie: () => cookieValue,
  });
}

describe("readPresentedCredential", () => {
  it("reads a bearer token from the Authorization header", () => {
    expect(present("Bearer sfp_abc")).toEqual({
      value: "sfp_abc",
      source: "header",
    });
  });

  it("reads a JWT session from the auth cookie", () => {
    expect(present(null, "eyJhbGciOi.jwt.sig")).toEqual({
      value: "eyJhbGciOi.jwt.sig",
      source: "cookie",
    });
  });

  it("refuses an API token presented as a cookie", () => {
    // Session fixation: an attacker who can plant a `token` cookie would
    // otherwise make the victim's browser act as the attacker's account, so
    // every note and entity the victim writes lands in the attacker's
    // campaigns while the UI shows them signed in as themselves. The browser
    // never legitimately holds an API token, so there is nothing to lose.
    expect(present(null, "sfp_attacker_token")).toBeNull();
  });

  it("still honours an API token from the Authorization header", () => {
    expect(present("Bearer sfp_abc", "sfp_attacker_token")).toEqual({
      value: "sfp_abc",
      source: "header",
    });
  });

  it("returns null when nothing is presented", () => {
    expect(present(null, null)).toBeNull();
  });

  it("ignores a non-Bearer Authorization scheme and falls back to the cookie", () => {
    expect(present("Basic dXNlcjpwYXNz", "jwt-value")).toEqual({
      value: "jwt-value",
      source: "cookie",
    });
  });

  it("treats an empty bearer value as no credential", () => {
    expect(present("Bearer ")).toBeNull();
  });

  it("trims a bearer value", () => {
    expect(present("Bearer  sfp_abc ")?.value).toBe("sfp_abc");
  });
});
