import type { IncomingMessage, ServerResponse } from "node:http";

import { createCampaignOSServer } from "@campaignos/mcp-server";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { PrismaUserRepository } from "@campaignos/database";

import { MCP_RATE_LIMIT, MCP_RATE_WINDOW_MS } from "../config/env";
import {
  API_TOKEN_PREFIX,
  ApiTokenService,
  OAUTH_TOKEN_PREFIX,
} from "../modules/apiToken/application/ApiTokenService";
import { hasIssuedTokenShape } from "../shared/credentialToken";
import { PrismaApiTokenRepository } from "../modules/apiToken/infrastructure/PrismaApiTokenRepository";
import { clientIpFrom } from "./clientIp";
import { applyPublicCors, handlePreflight } from "./cors";
import { bearerFrom } from "./mcpRequest";
import { publicOrigin } from "./oauthHandler";
import { WELL_KNOWN_PROTECTED_RESOURCE_FOR_MCP } from "./oauthMetadata";
import { rateLimiter } from "./rateLimiterInstance";
import { refuseAndDrain } from "./refuseAndDrain";
import { createInProcessFetch, INTERNAL_GRAPHQL_URL } from "./inProcessFetch";
import { resolveUsableAccount } from "./session";

// Instantiated here for the same reason uploadsStaticHandler does it: this is
// an HTTP route rather than a resolver, the repositories are stateless, and
// importing context.ts's service graph for two lookups would be the tail
// wagging the dog. The rate limiter is the exception — those counters are only
// meaningful process-wide, so that one comes from its own module.
const userRepository = new PrismaUserRepository();
const apiTokenService = new ApiTokenService(new PrismaApiTokenRepository());

function unauthorized(res: ServerResponse, detail: string): void {
  res.writeHead(401, {
    "Content-Type": "application/json",
    // Where a browser-based client starts. RFC 9728 says an unauthenticated
    // caller is told which metadata document describes this resource; from
    // there it finds the authorization server, registers itself and walks the
    // user through consent. A client that cannot do any of that simply reads
    // the message below and asks its user for a token.
    //
    // Note there is no audience check anywhere on this route, and that is not
    // an omission. The tokens this server accepts are opaque rows in its own
    // database, minted by its own authorization server — a token issued for
    // some other resource is not a token that exists here. RFC 8707's
    // confused-deputy problem is about bearer tokens from a *shared* issuer
    // being replayed across resources, which is a shape this design does not
    // have. Delegating to an external IdP later would bring it back, and the
    // check with it.
    // The RFC 9728-derived URL, not the bare well-known path. Both are served,
    // but this is the one a client that also constructs the URL itself will
    // arrive at, so advertising it keeps the two routes from disagreeing.
    "WWW-Authenticate": `Bearer realm="CampaignOS", error="invalid_token", resource_metadata="${publicOrigin()}${WELL_KNOWN_PROTECTED_RESOURCE_FOR_MCP}"`,
  });
  res.end(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code: -32001, message: detail },
      id: null,
    }),
  );
}

/**
 * Establishes that the presented token is live and its owner is still usable,
 * before any MCP work happens.
 *
 * Every GraphQL request the tools go on to make re-runs this — that is where
 * authorization actually lives, and this function grants nothing. It exists so
 * a bad credential is a clean 401 at the door rather than a tool call that
 * fails halfway through for reasons the model has to guess at, and so an
 * anonymous caller cannot spend the process's time on JSON-RPC it was never
 * going to be allowed to run.
 *
 * Returns the token's id rather than a boolean, because that id is the identity
 * this route should be rate-limited on — see serveMcp.
 */
async function verifyCredential(credential: string): Promise<string | null> {
  // The exact shape issued tokens have, not just the prefix: anything else
  // cannot match a stored hash, so it is refused without a lookup.
  if (
    !hasIssuedTokenShape(credential, API_TOKEN_PREFIX) &&
    !hasIssuedTokenShape(credential, OAUTH_TOKEN_PREFIX)
  ) {
    return null;
  }

  const apiToken = await apiTokenService.verifyToken(credential);

  if (!apiToken) {
    return null;
  }

  // The same live-account check resolveSessionUser runs for a JWT. There is no
  // session table in this system: ban and soft-delete take effect by being
  // re-derived from the user row on every request, so a path that skips it
  // keeps honouring an account the platform has already disowned.
  const account = resolveUsableAccount(
    await userRepository.findById(apiToken.UserId),
  );

  return account ? apiToken.Id.toString() : null;
}

function tooManyRequests(res: ServerResponse, retryAfterMs: number): void {
  res.writeHead(429, {
    "Content-Type": "application/json",
    "Retry-After": String(Math.ceil(retryAfterMs / 1000)),
  });
  res.end(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code: -32003, message: "Too many requests." },
      id: null,
    }),
  );
}

/**
 * The largest JSON-RPC body this route reads. The same 2 MiB as
 * server.ts's MAX_JSON_REQUEST_BYTES, restated rather than imported because
 * server.ts imports this module. /mcp is routed before server.ts's
 * chunked-body guard, and the SDK would otherwise `req.json()` whatever it was
 * sent, so this route caps its own body.
 */
export const MAX_MCP_REQUEST_BYTES = 2 * 1024 * 1024;

function jsonRpcError(
  res: ServerResponse,
  status: number,
  code: number,
  message: string,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(
    JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }),
  );
}

class BodyTooLargeError extends Error {}

/**
 * Reads the body, refusing it the moment it passes the cap — declared length
 * or not, so a chunked body with no Content-Length is held to the same limit.
 */
async function readCappedBody(req: IncomingMessage): Promise<string> {
  const declared = Number(req.headers["content-length"]);

  if (Number.isFinite(declared) && declared > MAX_MCP_REQUEST_BYTES) {
    throw new BodyTooLargeError();
  }

  const chunks: Buffer[] = [];
  let received = 0;

  // destroyOnReturn off: leaving a plain `for await` early destroys the
  // request, which resets the connection before the refusal can be read.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    received += buffer.length;

    if (received > MAX_MCP_REQUEST_BYTES) {
      throw new BodyTooLargeError();
    }

    chunks.push(buffer);
  }

  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Drained rather than destroyed: closing the socket while the client is still
 * sending resets the connection, and the client then sees the reset instead
 * of this answer. See refuseAndDrain.
 */
function refuseOversizedBody(req: IncomingMessage, res: ServerResponse): void {
  refuseAndDrain(req, res, {
    status: 413,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      error: { code: -32600, message: "Request body is too large." },
      id: null,
    }),
    // Enough for a body just over the cap to finish; a peer far past it is
    // cut off.
    maxDiscardBytes: 4 * MAX_MCP_REQUEST_BYTES,
  });
}

/**
 * Reads and parses the JSON-RPC message, or answers the request itself and
 * returns `undefined`.
 *
 * **A JSON array is refused.** The SDK accepts a batch and dispatches every
 * element concurrently, so one POST — one rate-limit unit — could run
 * thousands of tool calls. MCP removed JSON-RPC batching in 2025-06-18, so no
 * conforming client sends one.
 */
async function readMcpMessage(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<unknown> {
  let raw: string;

  try {
    raw = await readCappedBody(req);
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      refuseOversizedBody(req, res);
      return undefined;
    }

    throw error;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    jsonRpcError(res, 400, -32700, "Parse error: Invalid JSON");
    return undefined;
  }

  if (Array.isArray(parsed)) {
    jsonRpcError(
      res,
      400,
      -32600,
      "JSON-RPC batches are not supported; send one message per request.",
    );
    return undefined;
  }

  // Never `undefined` past this point (JSON cannot produce it), which matters:
  // the SDK treats an undefined parsedBody as "read the body yourself".
  return parsed;
}

/**
 * Serves the Model Context Protocol over Streamable HTTP, inside this process.
 *
 * **Stateless, and one server per request.** The transport takes no session id
 * and the MCP server is constructed from the credential this request
 * presented, then thrown away. That is not a performance shortcut — it is the
 * one property this endpoint cannot get wrong. A server built once at boot
 * would hold one user's token, and every other caller would read every
 * campaign that user can see. Making the credential a parameter rather than
 * module state is why packages/mcp-server was split from apps/mcp in the first
 * place; this is the seam it was left for.
 *
 * **The tools reach nothing directly.** They talk to this API over
 * `createInProcessFetch`, which answers `/graphql` and `/uploads/` inside the
 * process, so every resolver guard and visibility filter applies exactly as it
 * would to the web app. Folding MCP into the API process changed where the
 * code runs, not what it is allowed to do.
 */
export async function serveMcp(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  // A browser client reaches this endpoint by fetch() from its own origin, so
  // the preflight comes first and every answer below has to be readable
  // cross-origin — the 401 most of all, since its WWW-Authenticate is what
  // starts OAuth discovery. See cors.ts for why a wildcard is safe on a route
  // that refuses cookies.
  if (handlePreflight(req, res, "POST, OPTIONS")) {
    return;
  }

  applyPublicCors(res);

  // POST only. In stateless mode there is no session for a GET to listen on
  // or a DELETE to end, and the SDK would answer a GET with an SSE stream that
  // never closes — a connection slot held open for nothing.
  if ((req.method ?? "").toUpperCase() !== "POST") {
    jsonRpcError(res, 405, -32000, "Method not allowed.", { Allow: "POST" });
    req.resume();
    return;
  }

  const credential = bearerFrom(req);
  const tokenId = credential ? await verifyCredential(credential) : null;

  // A caller with no usable token is metered by IP, which is the only identity
  // it has. The bucket meters refusals; it does not spare the lookup that
  // produced them. A credential that is not exactly the shape this API issues
  // costs nothing (verifyCredential refuses it on sight), but a well-formed
  // unknown one still costs a hash and one indexed query, every time. That is
  // deliberate: refusing to look up anything from an address whose budget is
  // spent would let one misconfigured user behind a hosted MCP client — which
  // presents a single address for all of its users — lock every other user of
  // that client out.
  if (!credential || !tokenId) {
    const throttle = await rateLimiter.consume(
      `mcp:ip:${clientIpFrom(req)}`,
      MCP_RATE_LIMIT,
      MCP_RATE_WINDOW_MS,
    );

    if (!throttle.allowed) {
      tooManyRequests(res, throttle.retryAfterMs);
      return;
    }

    unauthorized(
      res,
      "This endpoint needs an access token. Either connect through OAuth (see the linked resource metadata), or create an API token under Account → API tokens and send it as `Authorization: Bearer sfp_…`.",
    );
    return;
  }

  // Authenticated traffic is metered per token rather than per IP. A hosted MCP
  // client presents one address for every user behind it, so an IP bucket meant
  // one heavy user throttled everybody — while the same token arriving from
  // several addresses escaped the limit entirely. The token is the real
  // identity on this route, and it is in hand by the time it matters.
  const throttle = await rateLimiter.consume(
    `mcp:token:${tokenId}`,
    MCP_RATE_LIMIT,
    MCP_RATE_WINDOW_MS,
  );

  if (!throttle.allowed) {
    tooManyRequests(res, throttle.retryAfterMs);
    return;
  }

  // Read here rather than by the SDK, after the credential and the rate limit
  // (so an anonymous caller cannot make the process buffer a body), and before
  // any MCP machinery exists.
  const message = await readMcpMessage(req, res);

  if (message === undefined) {
    return;
  }

  const server = createCampaignOSServer({
    apiUrl: INTERNAL_GRAPHQL_URL,
    token: credential,
    // Both upload sources are off here, and both for the same reason: the
    // filesystem and the network this process can reach are the deployment's,
    // not the caller's. A local path would read the API container's disk; a
    // URL fetch would originate next to Postgres. On a laptop those are the
    // user's own resources and the tools allow them.
    allowedRoots: [],
    allowRemoteImages: false,
    fetchImpl: createInProcessFetch(req),
  });

  const transport = new StreamableHTTPServerTransport({
    // Stateless: no session id, nothing retained between requests. It also
    // means this endpoint scales horizontally for free, since no replica owns
    // a caller's state.
    sessionIdGenerator: undefined,
    // Plain JSON rather than an SSE stream per call. Nothing here pushes
    // notifications, and a long-lived stream inside the API process is a
    // connection slot held for no benefit.
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, message);
  } finally {
    // Per-request lifetime, so neither outlives the answer. Closing the server
    // closes the transport with it; both are guarded because a client that
    // hangs up mid-response would otherwise leave one behind on every attempt.
    await transport.close().catch(() => {});
    await server.close().catch(() => {});
  }
}
