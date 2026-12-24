import type { IncomingMessage } from "node:http";

/**
 * Routing and credential *shape* for the /mcp endpoint.
 *
 * Split from mcpHandler.ts because these two are pure functions and that
 * module is not: importing it pulls in the MCP SDK, the tool definitions, the
 * GraphQL server and, through it, every service in the application. Deciding
 * whether a URL is this route should not cost that.
 */
/**
 * Exported because it is not only a route: RFC 9728 derives the
 * protected-resource metadata URL from the resource's own path, so
 * oauthMetadata.ts has to spell the same value. Two literals would drift, and
 * the drift is invisible — see the note on the well-known paths there.
 */
export const MCP_PATH = "/mcp";

export function isMcpRequest(url: string): boolean {
  const path = url.split("?")[0];

  // Exact match rather than a prefix: a prefix would hand /mcp-admin, and any
  // future route with a similar name, to the MCP transport.
  return path === MCP_PATH || path === `${MCP_PATH}/`;
}

export function bearerFrom(req: IncomingMessage): string | null {
  const header = req.headers.authorization;

  // Header only — deliberately not the `token` cookie the browser holds. A
  // cookie is attached by the browser rather than chosen by the caller, so
  // accepting one here would let any page on the internet drive this endpoint
  // as whoever is logged in. The GraphQL route has the same rule for API
  // tokens (see credential.ts); an endpoint whose entire client population is
  // non-browser software has no reason to relax it.
  if (!header?.toLowerCase().startsWith("bearer ")) {
    return null;
  }

  const value = header.slice("bearer ".length).trim();

  return value.length > 0 ? value : null;
}
