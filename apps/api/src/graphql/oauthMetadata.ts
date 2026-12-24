/**
 * Routing and the two discovery documents, kept apart from oauthHandler.ts.
 *
 * Same reasoning as mcpRequest.ts: these are pure functions, and that module
 * is not — importing it pulls in the Prisma repositories and the service
 * graph behind them. Deciding whether a URL is one of ours, or describing
 * what this server supports, should not cost that.
 *
 * The documents matter more than their size suggests. They are the only thing
 * a client reads before it commits to a flow, so a wrong path or a method we
 * do not actually accept is a failure at the worst moment — and one that no
 * amount of testing the endpoints themselves would catch.
 */
import { MCP_PATH } from "./mcpRequest";

export const WELL_KNOWN_PROTECTED_RESOURCE =
  "/.well-known/oauth-protected-resource";
export const WELL_KNOWN_AUTHORIZATION_SERVER =
  "/.well-known/oauth-authorization-server";

/**
 * Every spelling of a well-known document a client might ask for: the bare
 * path, and the same path with this resource's own path appended.
 *
 * The suffixed form is what RFC 9728 §3 and RFC 8414 §3.1 derive by inserting
 * the well-known segment *between the host and the path* — of the resource
 * identifier and of the issuer respectively. For the protected-resource
 * document that is unambiguous: the resource is `https://host/mcp`, so the
 * document belongs at `…/oauth-protected-resource/mcp`.
 *
 * For the authorization server it is not, and reasoning about it is how this
 * was got wrong. RFC 8414 derives from the *issuer*, which here is the bare
 * origin with no path — so the bare well-known path is genuinely the only URL
 * the spec requires, and an earlier version of this file said so and stopped
 * there. Real clients ask for the suffixed one anyway, deriving it from the
 * MCP endpoint's path rather than the issuer, and a client that asks and gets
 * the SPA's index.html does not fall back — it fails, several steps later,
 * naming a step it never reached.
 *
 * So both are served for both documents. The content does not vary by which
 * URL was used, so this costs nothing but a route, and it removes a whole
 * class of failure whose symptom is a healthy 200 carrying HTML.
 */
function bothSpellings(wellKnown: string): string[] {
  return [wellKnown, `${wellKnown}${MCP_PATH}`];
}

export const PROTECTED_RESOURCE_PATHS = bothSpellings(
  WELL_KNOWN_PROTECTED_RESOURCE,
);
export const AUTHORIZATION_SERVER_PATHS = bothSpellings(
  WELL_KNOWN_AUTHORIZATION_SERVER,
);

/** The RFC 9728 URL, which is what the /mcp challenge advertises. */
export const WELL_KNOWN_PROTECTED_RESOURCE_FOR_MCP =
  `${WELL_KNOWN_PROTECTED_RESOURCE}${MCP_PATH}` as const;

export const REGISTER_PATH = "/oauth/register";
export const AUTHORIZE_PATH = "/oauth/authorize";
export const TOKEN_PATH = "/oauth/token";

/**
 * The same three endpoints at the origin root.
 *
 * These are what a client uses when it does not read `authorization_endpoint`
 * and friends out of the metadata document, and instead assumes the
 * conventional names at the issuer root. That is not what RFC 8414 says to do
 * — the whole point of the document is that a server may put its endpoints
 * anywhere — but it is what was observed: an authorization request arrived at
 * `/authorize` with every parameter correct, client_id, redirect_uri, PKCE
 * challenge and state included, at a path this server had never published.
 *
 * Serving both costs three aliases and removes an entire failure mode. The
 * metadata keeps advertising the /oauth/ paths, because those are the honest
 * answer for a client that asks; these exist for the clients that do not.
 *
 * Narrow on purpose: exact paths, not a prefix. These names are generic
 * enough at the root that a prefix would be a real namespace grab against
 * apps/web's own routes.
 *
 * **There is deliberately no `/register` alias.** `/register` is already the
 * sign-up page (apps/web routeConfig.tsx), and taking it would break account
 * creation for every human to make dynamic registration work for a client
 * that could instead be handed a client_id by hand. A client that guesses
 * that path gets the sign-up page, which is wrong but survivable; the reverse
 * is not. If root-level registration ever becomes necessary it needs a
 * different name, not this one.
 */
export const ROOT_AUTHORIZE_PATH = "/authorize";
export const ROOT_TOKEN_PATH = "/token";

/** Every path that reaches each handler, in either spelling. */
export const REGISTER_PATHS = [REGISTER_PATH];
export const AUTHORIZE_PATHS = [AUTHORIZE_PATH, ROOT_AUTHORIZE_PATH];
export const TOKEN_PATHS = [TOKEN_PATH, ROOT_TOKEN_PATH];

export const OAUTH_PATHS = [
  ...PROTECTED_RESOURCE_PATHS,
  ...AUTHORIZATION_SERVER_PATHS,
  ...REGISTER_PATHS,
  ...AUTHORIZE_PATHS,
  ...TOKEN_PATHS,
];

export const OAUTH_SCOPES = ["campaignos:read", "campaignos:write"];

/**
 * The path prefixes this server owns outright.
 *
 * nginx proxies these wholesale rather than naming each endpoint, so that a
 * spelling nobody anticipated reaches the API and is answered with a real 404
 * instead of the SPA's index.html and a 200. This is the API's half of that
 * bargain: it must recognise the whole namespace, not only the paths it
 * serves, or an unknown one falls through to yoga and comes back as a GraphQL
 * error — which is a different lie, told by a different layer.
 *
 * `/oauth/consent` lives under one of these and is a React route, not an API
 * endpoint. nginx and the Vite proxy both send it to the SPA before it gets
 * here, so a 404 from this server is the correct answer to a direct hit.
 */
const OAUTH_NAMESPACES = ["/.well-known/", "/oauth/"];

/** The root-level endpoint aliases, which no prefix covers. */
export const ROOT_ALIASES = [ROOT_AUTHORIZE_PATH, ROOT_TOKEN_PATH];

function pathOf(url: string): string {
  return url.split("?")[0];
}

/** A path this server actually serves. */
export function isOAuthRequest(url: string): boolean {
  return OAUTH_PATHS.includes(pathOf(url));
}

/** A path this server answers for, whether or not it serves it. */
export function isOAuthNamespace(url: string): boolean {
  const path = pathOf(url);

  // The root aliases are named individually rather than covered by a prefix:
  // there is no namespace to claim at the origin root without taking routes
  // that belong to apps/web.
  return (
    OAUTH_NAMESPACES.some((prefix) => path.startsWith(prefix)) ||
    ROOT_ALIASES.includes(path)
  );
}

/** The resource identifier /mcp tokens are issued for. */
export function mcpResourceIdentifier(origin: string): string {
  return `${origin}/mcp`;
}

/** RFC 9728. Where the 401 from /mcp sends a client first. */
export function protectedResourceMetadata(origin: string) {
  return {
    resource: mcpResourceIdentifier(origin),
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: OAUTH_SCOPES,
  };
}

/** RFC 8414. What this server's authorization half supports. */
export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}${AUTHORIZE_PATH}`,
    token_endpoint: `${origin}${TOKEN_PATH}`,
    registration_endpoint: `${origin}${REGISTER_PATH}`,
    response_types_supported: ["code"],
    // No refresh_token grant, and that is a stated limitation rather than an
    // omission: the access tokens this server issues do not expire, and are
    // revoked from the account page. A short expiry with no refresh would
    // only mean re-consenting every week.
    grant_types_supported: ["authorization_code"],
    // S256 only. "plain" is refused in the domain, so advertising it would be
    // a lie a client would discover at the worst moment.
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: OAUTH_SCOPES,
  };
}
