import type { IncomingMessage, ServerResponse } from "node:http";

import {
  DomainError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@campaignos/domain";

import {
  OAUTH_RATE_LIMIT,
  OAUTH_RATE_WINDOW_MS,
  WEB_ORIGIN,
} from "../config/env";
import { clientIpFrom } from "./clientIp";
import { applyPublicCors, handlePreflight } from "./cors";
import {
  AUTHORIZE_PATHS,
  REGISTER_PATHS,
  TOKEN_PATHS,
  AUTHORIZATION_SERVER_PATHS,
  PROTECTED_RESOURCE_PATHS,
  authorizationServerMetadata,
  isOAuthRequest,
  mcpResourceIdentifier as resourceIdentifierFor,
  protectedResourceMetadata,
} from "./oauthMetadata";
import { oauthService } from "./oauthInstance";
import { rateLimiter } from "./rateLimiterInstance";
import { refuseAndDrain } from "./refuseAndDrain";

/**
 * The OAuth 2.1 endpoints, served by the same node:http listener as
 * /graphql, /uploads/ and /mcp.
 *
 * They exist so a browser-based AI client can connect without a pasted
 * token: it discovers this server from the 401 on /mcp, registers itself,
 * sends the user here to approve, and redeems a code for an access token.
 *
 * The user-facing half of that — logging in and approving — is deliberately
 * *not* here. /oauth/authorize hands off to apps/web, which already knows how
 * to authenticate someone, including lockout, ban and soft-delete. An
 * authorization server that grew its own login form would be a second place
 * for all of that to be got wrong.
 */
/** Small: these are metadata documents and short form posts, not uploads. */
const MAX_BODY_BYTES = 64 * 1024;

/**
 * The public origin this deployment is reached at.
 *
 * WEB_ORIGIN rather than a new setting: nginx serves the web app and this API
 * on one origin, and an issuer that disagreed with the origin a client
 * actually reached would fail metadata validation in every compliant client.
 * It is also already fail-fast at boot, so there is no half-configured state.
 */
export function publicOrigin(): string {
  return WEB_ORIGIN.replace(/\/$/, "");
}

/** The resource identifier /mcp tokens are bound to (RFC 8707). */
export function mcpResourceIdentifier(): string {
  return resourceIdentifierFor(publicOrigin());
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json",
    // Metadata is public and cacheable; everything else here is a one-off
    // answer about a credential and must not be stored by anything.
    "Cache-Control": status === 200 ? "public, max-age=300" : "no-store",
  });
  res.end(JSON.stringify(body));
}

function oauthError(
  res: ServerResponse,
  status: number,
  error: string,
  description: string,
): void {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify({ error, error_description: description }));
}

class BodyTooLargeError extends Error {}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let received = 0;

  // destroyOnReturn off: leaving a plain `for await` early destroys the
  // request, which resets the connection before the refusal can be read.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    received += (chunk as Buffer).length;

    if (received > MAX_BODY_BYTES) {
      throw new BodyTooLargeError();
    }

    chunks.push(chunk as Buffer);
  }

  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Registration metadata, or a ValidationError.
 *
 * Raw `JSON.parse` here reported a caller's typo as a 500 `server_error`,
 * which is worse than untidy: 500 is the class a client retries, so a
 * malformed request became a retry loop instead of a message. `null` and a
 * bare array parse fine and then throw on property access, so the shape is
 * checked rather than only the syntax.
 */
function parseJsonObject(raw: string): Record<string, unknown> {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ValidationError("Request body must be a JSON object.");
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ValidationError("Request body must be a JSON object.");
  }

  return parsed as Record<string, unknown>;
}

function serveProtectedResourceMetadata(res: ServerResponse): void {
  json(res, 200, protectedResourceMetadata(publicOrigin()));
}

function serveAuthorizationServerMetadata(res: ServerResponse): void {
  json(res, 200, authorizationServerMetadata(publicOrigin()));
}

/**
 * RFC 7591 dynamic client registration.
 *
 * Open by design — a user should not have to pre-register the app they are
 * about to connect, and that is the entire reason this phase exists.
 * Registering grants nothing: what protects the user is the consent screen,
 * which names the client and shows where it wants to send them.
 */
async function handleRegister(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = parseJsonObject(await readBody(req));

  const redirectUris = Array.isArray(body.redirect_uris)
    ? body.redirect_uris.filter(
        (value): value is string => typeof value === "string",
      )
    : [];

  const client = await oauthService.registerClient({
    clientName:
      typeof body.client_name === "string" && body.client_name.trim()
        ? body.client_name
        : "Unnamed client",
    redirectUris,
  });

  res.writeHead(201, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  res.end(
    JSON.stringify({
      client_id: client.Id.toString(),
      client_name: client.ClientName,
      redirect_uris: client.RedirectUris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code"],
      response_types: ["code"],
      client_id_issued_at: Math.floor(client.CreatedAt.getTime() / 1000),
    }),
  );
}

/**
 * The authorization endpoint. Validates what it can, then hands the user to
 * the web app's consent screen.
 *
 * The parameters travel in the redirect rather than being stashed
 * server-side, which is safe because the approval mutation re-validates every
 * one of them against the database. A hand-forged consent URL can therefore
 * only ever produce a code for a client that really is registered, pointing
 * at a URI that client really did register — which is exactly what coming
 * through this endpoint produces.
 */
async function handleAuthorize(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const url = new URL(req.url ?? "/", publicOrigin());
  const params = url.searchParams;

  const clientId = params.get("client_id") ?? "";
  const redirectUri = params.get("redirect_uri") ?? "";
  const responseType = params.get("response_type") ?? "";
  const codeChallenge = params.get("code_challenge") ?? "";
  const codeChallengeMethod = params.get("code_challenge_method") ?? "";

  // Validated before anything is echoed to the redirect target. An
  // unregistered redirect_uri is the one error that must never be reported by
  // redirecting to it — that *is* the open redirect.
  await oauthService.validateAuthorizationRequest(clientId, redirectUri);

  const state = params.get("state") ?? "";

  // From here on the client is known and the target is registered, so errors
  // may safely go back to it in the manner the spec expects.
  const fail = (error: string, description: string): void => {
    const target = new URL(redirectUri);

    target.searchParams.set("error", error);
    target.searchParams.set("error_description", description);

    if (state) {
      target.searchParams.set("state", state);
    }

    res.writeHead(302, {
      Location: target.toString(),
      "Cache-Control": "no-store",
    });
    res.end();
  };

  if (responseType !== "code") {
    fail(
      "unsupported_response_type",
      "Only the authorization code flow is supported.",
    );
    return;
  }

  if (!codeChallenge || codeChallengeMethod !== "S256") {
    fail(
      "invalid_request",
      "A PKCE code_challenge with code_challenge_method=S256 is required.",
    );
    return;
  }

  const consent = new URL("/oauth/consent", publicOrigin());

  for (const key of [
    "client_id",
    "redirect_uri",
    "code_challenge",
    "code_challenge_method",
    "state",
    "scope",
    "resource",
  ]) {
    const value = params.get(key);

    if (value) {
      consent.searchParams.set(key, value);
    }
  }

  res.writeHead(302, {
    Location: consent.toString(),
    "Cache-Control": "no-store",
  });
  res.end();
}

/** Redeems an authorization code for an access token. */
async function handleToken(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const form = new URLSearchParams(await readBody(req));

  if (form.get("grant_type") !== "authorization_code") {
    oauthError(
      res,
      400,
      "unsupported_grant_type",
      "Only the authorization_code grant is supported.",
    );
    return;
  }

  try {
    const issued = await oauthService.exchangeCode({
      code: form.get("code") ?? "",
      clientId: form.get("client_id") ?? "",
      redirectUri: form.get("redirect_uri") ?? "",
      codeVerifier: form.get("code_verifier") ?? "",
    });

    res.writeHead(200, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(
      JSON.stringify({
        access_token: issued.accessToken,
        token_type: "Bearer",
        scope:
          issued.scope === "READ_WRITE"
            ? "campaignos:read campaignos:write"
            : "campaignos:read",
      }),
    );
  } catch (error) {
    // Not a verdict on the code: the database was unreachable, say. RFC 6749
    // clients discard a code on invalid_grant, so a fault answered that way
    // made a sign-in that a retry would have completed start over.
    if (!(error instanceof DomainError)) {
      console.error("OAuth token exchange failed", error);
      oauthError(
        res,
        500,
        "server_error",
        "The token could not be issued. Try again.",
      );
      return;
    }

    // One answer for every refusal. Distinguishing "no such code" from "wrong
    // verifier" would turn this into an oracle for narrowing down a stolen
    // code.
    oauthError(
      res,
      400,
      "invalid_grant",
      "That authorization code is not valid.",
    );
  }
}

export { isOAuthRequest };

export async function serveOAuth(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const path = (req.url ?? "/").split("?")[0];
  const method = (req.method ?? "GET").toUpperCase();

  // Answered before the rate limiter, because a preflight is the browser's
  // question and not the caller's request — spending an IP budget on it would
  // halve the effective limit for exactly the clients this phase is for.
  //
  // /oauth/authorize is excluded from needing any of this: it is a top-level
  // navigation, not a fetch, and CORS does not apply to one. It still carries
  // the headers below, which costs nothing and keeps the route uniform.
  if (handlePreflight(req, res, "GET, POST, OPTIONS")) {
    return;
  }

  // Every response from here on, including the 429 and the 405 — a client that
  // cannot read *why* it failed is in the same position as one that got no
  // answer at all.
  applyPublicCors(res);

  // Each document answers at both its spellings — the bare well-known path and
  // the one with /mcp appended — because clients split on which they ask for
  // and a wrong guess is answered by the SPA with a 200 and HTML rather than
  // anything a client can act on. See the note on the constants in
  // oauthMetadata.ts for why the authorization-server document needs this too,
  // even though the spec does not strictly require it.
  if (PROTECTED_RESOURCE_PATHS.includes(path) && method === "GET") {
    serveProtectedResourceMetadata(res);
    return;
  }

  if (AUTHORIZATION_SERVER_PATHS.includes(path) && method === "GET") {
    serveAuthorizationServerMetadata(res);
    return;
  }

  // Registration and the token endpoint are unauthenticated and openly
  // reachable, so they get an IP budget before they get any work. Metadata is
  // exempt: it is static, cacheable and a client legitimately fetches it on
  // every connection.
  const throttle = await rateLimiter.consume(
    `oauth:ip:${clientIpFrom(req)}`,
    OAUTH_RATE_LIMIT,
    OAUTH_RATE_WINDOW_MS,
  );

  if (!throttle.allowed) {
    res.writeHead(429, {
      "Content-Type": "application/json",
      "Retry-After": String(Math.ceil(throttle.retryAfterMs / 1000)),
    });
    res.end(
      JSON.stringify({
        error: "temporarily_unavailable",
        error_description: "Too many requests.",
      }),
    );
    return;
  }

  try {
    if (REGISTER_PATHS.includes(path) && method === "POST") {
      await handleRegister(req, res);
      return;
    }

    if (AUTHORIZE_PATHS.includes(path) && method === "GET") {
      await handleAuthorize(req, res);
      return;
    }

    if (TOKEN_PATHS.includes(path) && method === "POST") {
      await handleToken(req, res);
      return;
    }

    // A path this server serves, reached by a method it does not — versus one
    // it never served at all. Distinguished because they mean different
    // things to a caller: 405 says "you are at the right URL", 404 says "this
    // is not an endpoint". Returning 405 for both would tell a client probing
    // for an optional document that it exists.
    if (isOAuthRequest(path)) {
      res.writeHead(405, { Allow: "GET, POST, OPTIONS" });
      res.end();
      return;
    }

    oauthError(
      res,
      404,
      "not_found",
      "This server does not serve that endpoint.",
    );
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      refuseAndDrain(req, res, {
        status: 413,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
        body: JSON.stringify({
          error: "invalid_request",
          error_description: "Request body is too large.",
        }),
        maxDiscardBytes: 4 * MAX_BODY_BYTES,
      });
      return;
    }

    if (error instanceof NotFoundError || error instanceof ForbiddenError) {
      oauthError(res, 400, "invalid_request", error.message);
      return;
    }

    if (error instanceof ValidationError || error instanceof DomainError) {
      oauthError(
        res,
        400,
        // Only registration has metadata to be invalid.
        REGISTER_PATHS.includes(path)
          ? "invalid_client_metadata"
          : "invalid_request",
        error.message,
      );
      return;
    }

    oauthError(res, 500, "server_error", "Something went wrong.");
  }
}
