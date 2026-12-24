import { describe, expect, it } from "vitest";

import {
  AUTHORIZE_PATH,
  AUTHORIZE_PATHS,
  REGISTER_PATHS,
  TOKEN_PATHS,
  OAUTH_PATHS,
  REGISTER_PATH,
  TOKEN_PATH,
  WELL_KNOWN_AUTHORIZATION_SERVER,
  WELL_KNOWN_PROTECTED_RESOURCE,
  WELL_KNOWN_PROTECTED_RESOURCE_FOR_MCP,
  authorizationServerMetadata,
  isOAuthNamespace,
  isOAuthRequest,
  mcpResourceIdentifier,
  protectedResourceMetadata,
} from "./oauthMetadata";

const ORIGIN = "https://campaignos.example";

describe("the root-level endpoint aliases", () => {
  // A client that reads the metadata document uses the /oauth/ paths. One that
  // assumes the conventional names at the issuer root uses these. Both were
  // observed against the same deployment — an authorization request arrived at
  // /authorize with every parameter correct, at a path never published — so
  // both are served.
  it.each([
    ["/authorize", AUTHORIZE_PATHS],
    ["/token", TOKEN_PATHS],
  ])("routes %s to the same handler as its /oauth/ spelling", (root, paths) => {
    expect(paths).toContain(root);
    expect(paths.length).toBe(2);
    expect(isOAuthRequest(root)).toBe(true);
    expect(isOAuthNamespace(root)).toBe(true);
  });

  it("never claims /register, which is the sign-up page", () => {
    // The collision that nearly shipped. apps/web routes /register to account
    // creation; aliasing it to dynamic client registration would break sign-up
    // for every human, to help a client that can be handed a client_id by
    // hand. A client guessing that path gets the sign-up page — wrong but
    // survivable. The reverse is not.
    expect(REGISTER_PATHS).toEqual(["/oauth/register"]);
    expect(isOAuthNamespace("/register")).toBe(false);
    expect(isOAuthRequest("/register")).toBe(false);
  });

  it("claims nothing else at the root", () => {
    // Exact paths, never a prefix: /authorize and /token are generic enough
    // there that a prefix would take routes belonging to apps/web.
    ["/authorized", "/tokens", "/authorize/extra", "/"].forEach((path) => {
      expect(isOAuthNamespace(path)).toBe(false);
    });
  });
});

describe("the namespace this server owns", () => {
  // The routing inversion. nginx and the Vite proxy send whole prefixes here
  // rather than a list of paths, so that a spelling nobody anticipated is
  // answered by this server — with a 404 — instead of by the SPA with a 200
  // and index.html. Four production failures had that exact shape before the
  // prefixes replaced the list, so what is asserted here is the property that
  // ends the class, not the paths that happened to be missing.
  it.each([
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/mcp",
    "/.well-known/oauth-authorization-server/mcp",
    // Listed in the MCP spec as a discovery fallback and not served — the
    // point is that it reaches this server to be refused, rather than being
    // answered with HTML.
    "/.well-known/openid-configuration",
    "/.well-known/anything-invented-later",
    "/oauth/register",
    "/oauth/something-added-later",
  ])("claims %s", (path) => {
    expect(isOAuthNamespace(path)).toBe(true);
  });

  it.each([
    // Belongs to the SPA: the one step of this flow a human sees.
    "/oauth/consent",
    // Belongs to whatever answers ACME; proxying it breaks TLS renewal.
    "/.well-known/acme-challenge/xyz",
  ])("leaves %s alone at the API's own door", (path) => {
    // Both are carved out in nginx.conf and vite.config.ts before they get
    // here, so this asserts the weaker thing that is still true: neither is a
    // path this server serves, so a direct hit is correctly a 404 rather than
    // something pretending to be an endpoint.
    expect(isOAuthRequest(path)).toBe(false);
  });

  it("does not claim paths outside the two prefixes", () => {
    ["/graphql", "/mcp", "/uploads/x.png", "/oauthx", "/"].forEach((path) => {
      expect(isOAuthNamespace(path)).toBe(false);
    });
  });
});

describe("every discovery document answers at both of its spellings", () => {
  // Written over the set rather than per-document on purpose. The bug this
  // replaces was fixing the rule for the protected-resource document and
  // reasoning — correctly, from RFC 8414 — that the authorization-server
  // document did not need it, because the issuer has no path. Clients ask
  // anyway, and get index.html. A per-document test would have passed while
  // production stayed broken; this one fails the moment a document is added
  // or a spelling is dropped.
  it.each([
    ["protected-resource", WELL_KNOWN_PROTECTED_RESOURCE],
    ["authorization-server", WELL_KNOWN_AUTHORIZATION_SERVER],
  ])("routes %s at the bare path and with /mcp appended", (_name, bare) => {
    expect(isOAuthRequest(bare)).toBe(true);
    expect(isOAuthRequest(`${bare}/mcp`)).toBe(true);
    expect(isOAuthRequest(`${bare}?x=1`)).toBe(true);
  });

  it("still refuses anything else under those prefixes", () => {
    // These are exact paths, never a prefix — a prefix would capture
    // /.well-known/acme-challenge/... and break certificate renewal.
    expect(isOAuthRequest("/.well-known/oauth-protected-resource/other")).toBe(
      false,
    );
    expect(
      isOAuthRequest("/.well-known/oauth-authorization-server/other"),
    ).toBe(false);
    expect(isOAuthRequest("/.well-known/acme-challenge/xyz")).toBe(false);
  });
});

describe("where the protected-resource document is published (RFC 9728)", () => {
  it("serves the URL the spec derives from the resource identifier", () => {
    // §3: the well-known suffix is inserted between the host and the path of
    // the resource identifier. Derived here from the published `resource`
    // rather than written out, so this asserts the rule and not a string that
    // was copied from the implementation.
    const resource = new URL(protectedResourceMetadata(ORIGIN).resource);
    const derived = `${WELL_KNOWN_PROTECTED_RESOURCE}${resource.pathname}`;

    expect(WELL_KNOWN_PROTECTED_RESOURCE_FOR_MCP).toBe(derived);
    expect(isOAuthRequest(derived)).toBe(true);
  });

  it("still serves the bare well-known path", () => {
    // Not redundant with the above: clients split on which they ask for, and
    // dropping either one strands the half that uses it. The bare path is
    // what a client following the 401's resource_metadata link has always
    // been sent to.
    expect(isOAuthRequest(WELL_KNOWN_PROTECTED_RESOURCE)).toBe(true);
  });

  it("does not swallow anything else under the well-known prefix", () => {
    // The fix is two exact paths, not a prefix. A prefix here would capture
    // /.well-known/acme-challenge/... and break certificate renewal.
    expect(isOAuthRequest("/.well-known/oauth-protected-resource/other")).toBe(
      false,
    );
    expect(isOAuthRequest("/.well-known/acme-challenge/xyz")).toBe(false);
  });
});

describe("isOAuthRequest", () => {
  it("matches every published endpoint, with or without a query", () => {
    OAUTH_PATHS.forEach((path) => {
      expect(isOAuthRequest(path)).toBe(true);
      expect(isOAuthRequest(`${path}?client_id=abc`)).toBe(true);
    });
  });

  it("does not match a path that merely starts the same way", () => {
    // A prefix match would hand /oauth/consent — a page in apps/web, and the
    // one step of this flow a human sees — to an API handler that has never
    // heard of it.
    expect(isOAuthRequest("/oauth/consent")).toBe(false);
    expect(isOAuthRequest("/oauth/registered")).toBe(false);
    expect(isOAuthRequest("/oauth")).toBe(false);
    expect(isOAuthRequest("/.well-known/acme-challenge/xyz")).toBe(false);
    expect(isOAuthRequest("/graphql")).toBe(false);
    expect(isOAuthRequest("/mcp")).toBe(false);
  });
});

describe("protected resource metadata (RFC 9728)", () => {
  it("names this deployment's /mcp and points at itself as the issuer", () => {
    const doc = protectedResourceMetadata(ORIGIN);

    expect(doc.resource).toBe(`${ORIGIN}/mcp`);
    expect(doc.authorization_servers).toEqual([ORIGIN]);
  });

  it("advertises header-only bearer presentation", () => {
    // The /mcp route refuses a token from the browser's cookie, so saying
    // anything else here would document a path that does not work.
    expect(protectedResourceMetadata(ORIGIN).bearer_methods_supported).toEqual([
      "header",
    ]);
  });
});

describe("authorization server metadata (RFC 8414)", () => {
  const doc = authorizationServerMetadata(ORIGIN);

  it("points at endpoints this server actually serves", () => {
    // The paths here and the paths the handler routes on are the same
    // constants, so they cannot drift — this asserts they are absolute and
    // rooted at the issuer, which is what a client resolves against.
    expect(doc.authorization_endpoint).toBe(`${ORIGIN}${AUTHORIZE_PATH}`);
    expect(doc.token_endpoint).toBe(`${ORIGIN}${TOKEN_PATH}`);
    expect(doc.registration_endpoint).toBe(`${ORIGIN}${REGISTER_PATH}`);
    expect(doc.issuer).toBe(ORIGIN);
  });

  it("advertises S256 and nothing else", () => {
    // "plain" is refused in the domain. Advertising it would be a lie a
    // client discovers only when its exchange fails.
    expect(doc.code_challenge_methods_supported).toEqual(["S256"]);
  });

  it("advertises no refresh grant, because there is none", () => {
    // Tokens do not expire and are revoked from the account page. A client
    // told it could refresh would build a path that always fails.
    expect(doc.grant_types_supported).toEqual(["authorization_code"]);
    expect(doc.grant_types_supported).not.toContain("refresh_token");
  });

  it("declares public clients, matching a server that stores no secret", () => {
    expect(doc.token_endpoint_auth_methods_supported).toEqual(["none"]);
  });
});

describe("mcpResourceIdentifier", () => {
  it("is the same value the protected-resource document publishes", () => {
    expect(mcpResourceIdentifier(ORIGIN)).toBe(
      protectedResourceMetadata(ORIGIN).resource,
    );
  });
});
