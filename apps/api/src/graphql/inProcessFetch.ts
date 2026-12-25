import { IncomingMessage, ServerResponse } from "node:http";

import { UPLOADS_DIR } from "../config/env";
import { CapturingResponse } from "./capturingResponse";
import { serveUpload } from "./uploadsStaticHandler";
import { yoga } from "./server";

/**
 * The origin the MCP server addresses this process by.
 *
 * Synthetic on purpose. Nothing resolves it and nothing connects to it — it
 * exists so `CampaignOSClient` can keep working in absolute URLs (it derives
 * an uploads origin from the GraphQL URL, and refuses a path that escapes it)
 * while every request it makes is answered inside this process.
 */
export const INTERNAL_ORIGIN = "http://campaignos.internal";
export const INTERNAL_GRAPHQL_URL = `${INTERNAL_ORIGIN}/graphql`;

function requestFrom(input: RequestInfo | URL, init?: RequestInit): Request {
  return input instanceof Request && !init ? input : new Request(input, init);
}

/**
 * Replays a request the MCP server made against the uploads route.
 *
 * Only the URL and the headers are synthesized: those are the whole of what
 * serveUpload reads off an IncomingMessage, and the credential it
 * authenticates with is in them.
 */
async function dispatchUpload(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const headers: Record<string, string> = {};

  request.headers.forEach((value, key) => {
    headers[key] = value;
  });

  const capture = new CapturingResponse();
  const incoming = {
    method: request.method,
    url: `${url.pathname}${url.search}`,
    headers,
  } as unknown as IncomingMessage;

  // A caller that gives up stops the file read with it.
  request.signal.addEventListener("abort", () => capture.destroy(), {
    once: true,
  });

  try {
    await serveUpload(
      incoming,
      capture as unknown as ServerResponse,
      UPLOADS_DIR,
    );
  } catch {
    if (capture.headersSent) {
      capture.destroy();
    }
  }

  // serveUpload's promise resolves once the headers are written and before the
  // body is complete: its happy path answers by piping a file in, and the pipe
  // outlives the call. Never end a response it has started — that truncates
  // the pipe, which is how a portrait came back as a zero-byte image the first
  // time this was written. Only the file stream may end it.
  if (!capture.headersSent) {
    capture.writeHead(500);
    capture.end();
  }

  return capture.toResponse();
}

/**
 * A `fetch` that answers inside this process instead of over a socket.
 *
 * This is the piece that makes hosting MCP inside the API worth doing. The
 * MCP server stays what it has always been — a client of the GraphQL API,
 * holding no privilege of its own and reaching nothing the resolvers do not
 * hand it — but its requests never leave the process, which means there is no
 * second peer for the API to decide whether to believe.
 *
 * That last part is the whole trap avoided. `clientIp.ts` is default-deny
 * about X-Forwarded-For and TRUSTED_PROXY_IPS names exactly one peer, so an
 * MCP server that called this API over the network would arrive as an
 * untrusted peer and every one of its users would key on a single address —
 * one heavy caller throttling everybody. Here `req` is the caller's own
 * connection, passed through to yoga unchanged, so an MCP user is rate-limited
 * as themselves, exactly like a browser.
 *
 * @param req the MCP request being served, whose connection is the real
 *   caller's — used for the client address and nothing else.
 */
export function createInProcessFetch(req: IncomingMessage): typeof fetch {
  return async function inProcessFetch(input, init) {
    const request = requestFrom(input, init);
    const url = new URL(request.url);

    if (url.pathname === "/graphql") {
      // A detached response object rather than the live one: the MCP request's
      // own ServerResponse is being written by the transport, and a resolver
      // that set a cookie on it would be writing headers into somebody's MCP
      // stream. Nothing the MCP server sends reaches such a resolver today —
      // its documents are a closed, schema-validated set — but the seam is
      // cheap to close and expensive to notice later.
      const detached = new ServerResponse(req);

      return yoga.fetch(request, { req, res: detached });
    }

    if (url.pathname.startsWith("/uploads/")) {
      return dispatchUpload(request);
    }

    return new Response("Not found", { status: 404 });
  };
}
