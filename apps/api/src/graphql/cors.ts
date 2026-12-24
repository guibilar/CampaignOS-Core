import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * Cross-origin access for the two routes a browser-based AI client talks to:
 * the OAuth 2.1 endpoints and /mcp.
 *
 * **Why these are wildcard when /graphql is an allowlist.** The SPA's endpoint
 * authenticates with a cookie, so it must name one origin and set
 * `credentials: true` — reflecting any origin there would hand every page on
 * the internet a logged-in session. These routes are the opposite shape by
 * construction: the OAuth endpoints carry no credential at all, and /mcp reads
 * its bearer token from the Authorization header and *deliberately refuses the
 * cookie* (see mcpRequest.ts). With no credentials in play, a hostile page
 * gains nothing from being allowed to send the request — it still has to
 * supply a token it does not have. The wildcard is safe here precisely
 * because of that earlier decision, and it stops being safe the moment
 * anything on these paths starts trusting a cookie.
 *
 * Whose origin is it anyway? A client like claude.ai runs in the browser and
 * fetches discovery, registration, the token endpoint and /mcp from its own
 * origin. There is no list of those origins to allowlist — dynamic client
 * registration exists exactly because they are not known in advance.
 */

/**
 * Request headers a browser must be granted before it will send them.
 *
 * Named rather than reflected back from Access-Control-Request-Headers: a
 * reflecting server allows anything a caller asks for, and this list is short
 * enough that the extra permissiveness buys nothing.
 */
const ALLOWED_REQUEST_HEADERS = [
  "Authorization",
  "Content-Type",
  "Accept",
  // The Streamable HTTP transport's own headers. Last-Event-ID is for stream
  // resumption, which this stateless endpoint does not offer — allowed anyway
  // so a client that sends it gets a real answer rather than a CORS failure it
  // has to guess the cause of.
  "Mcp-Session-Id",
  "MCP-Protocol-Version",
  "Last-Event-ID",
].join(", ");

/**
 * Response headers JavaScript may read.
 *
 * WWW-Authenticate is the load-bearing one. /mcp's 401 carries
 * `resource_metadata=…`, which is the first link in the discovery chain that
 * leads a browser client all the way to consent. Unexposed, fetch() hides it
 * and the entire OAuth flow is invisible to the client that needs it most.
 */
const EXPOSED_RESPONSE_HEADERS = [
  "WWW-Authenticate",
  "Mcp-Session-Id",
  "Retry-After",
].join(", ");

/**
 * Marks a response as cross-origin readable. Call before writing anything —
 * writeHead merges with headers already set, so a handler downstream does not
 * have to know about this.
 */
export function applyPublicCors(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Expose-Headers", EXPOSED_RESPONSE_HEADERS);
  // Two origins asking for the same URL get different Vary-correct answers
  // from a cache. The value does not vary today, but a shared cache that
  // learned otherwise later would be poisoning it.
  res.setHeader("Vary", "Origin");
}

/**
 * Answers a CORS preflight, returning whether it did.
 *
 * Without this an OPTIONS reaches the method router and is refused with 405 —
 * which the browser reads as "preflight failed", so the real request is never
 * sent. Every POST here is JSON or carries an Authorization header, so every
 * one of them is preflighted.
 */
export function handlePreflight(
  req: IncomingMessage,
  res: ServerResponse,
  methods: string,
): boolean {
  if ((req.method ?? "").toUpperCase() !== "OPTIONS") {
    return false;
  }

  applyPublicCors(res);
  res.writeHead(204, {
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": ALLOWED_REQUEST_HEADERS,
    // A day. The preflight answer is static, and re-asking on every JSON-RPC
    // call would double the request count for the whole session.
    "Access-Control-Max-Age": "86400",
    "Content-Length": "0",
  });
  res.end();

  return true;
}
