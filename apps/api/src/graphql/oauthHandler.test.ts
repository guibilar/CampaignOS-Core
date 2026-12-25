import { Readable } from "node:stream";
import { createServer, ServerResponse, type IncomingMessage } from "node:http";
import { Socket, type AddressInfo } from "node:net";
import { DomainError, ValidationError } from "@campaignos/domain";
import { describe, expect, it, vi } from "vitest";

import { serveOAuth } from "./oauthHandler";
import { oauthService } from "./oauthInstance";

/**
 * Handler-level tests: what a caller on the wire sees.
 *
 * The document *contents* are covered by oauthMetadata.test.ts and the grant
 * logic by OAuthService.test.ts. What is left — and what nothing else could
 * have caught — is the HTTP shell: whether a browser is allowed to read the
 * answer, and whether a malformed request is reported as the caller's fault.
 * Both were wrong until a pentest of the running server found them, because
 * every earlier check used curl, which neither enforces CORS nor cares which
 * error class it is handed.
 */
function requestWith(
  url: string,
  {
    method = "GET",
    headers = {},
    body,
  }: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {},
): IncomingMessage {
  const req = Readable.from(
    body === undefined ? [] : [Buffer.from(body, "utf8")],
  ) as unknown as IncomingMessage;

  return Object.assign(req, {
    method,
    url,
    headers,
    socket: new Socket(),
  });
}

function capturingResponse(): ServerResponse & {
  captured: { status: number; headers: Record<string, string>; body: string };
} {
  const res = new ServerResponse(requestWith("/"));
  const captured = { status: 0, headers: {}, body: "" };
  const setHeader = res.setHeader.bind(res);

  res.setHeader = ((name: string, value: string | number | string[]) => {
    Object.assign(captured.headers, { [name]: String(value) });

    return setHeader(name, value);
  }) as ServerResponse["setHeader"];

  res.writeHead = ((status: number, headers?: Record<string, string>) => {
    captured.status = status;
    Object.assign(captured.headers, headers ?? {});

    return res;
  }) as ServerResponse["writeHead"];

  res.end = ((chunk?: string) => {
    captured.body = typeof chunk === "string" ? chunk : "";

    return res;
  }) as ServerResponse["end"];

  return Object.assign(res, { captured });
}

const CLIENT_ORIGIN = { origin: "https://claude.ai" };

describe("cross-origin access to the OAuth endpoints", () => {
  it("lets a browser read the discovery documents", async () => {
    // A browser-based client fetches these from its own origin. Without the
    // header the response arrives and is then discarded by the browser — the
    // client sees a network error and OAuth never starts, on a route that
    // returns a healthy 200 to curl.
    const res = capturingResponse();

    await serveOAuth(
      requestWith("/.well-known/oauth-protected-resource", {
        headers: CLIENT_ORIGIN,
      }),
      res,
    );

    expect(res.captured.status).toBe(200);
    expect(res.captured.headers["Access-Control-Allow-Origin"]).toBe("*");
  });

  it("serves the document at the RFC 9728 path, not only the bare one", async () => {
    // The failure this catches was found in production: the spec-derived URL
    // fell through to the SPA and returned index.html with a 200, so a client
    // that builds the URL itself got HTML where JSON was promised and failed
    // several steps later with an error that named the wrong step.
    const res = capturingResponse();

    await serveOAuth(
      requestWith("/.well-known/oauth-protected-resource/mcp", {
        headers: CLIENT_ORIGIN,
      }),
      res,
    );

    expect(res.captured.status).toBe(200);
    expect(JSON.parse(res.captured.body).resource).toMatch(/\/mcp$/);
  });

  it.each([
    ["/.well-known/oauth-protected-resource/mcp", "resource"],
    ["/.well-known/oauth-authorization-server/mcp", "issuer"],
  ])("serves %s as JSON, not the SPA", async (path, field) => {
    // Both suffixed spellings, over the wire. The authorization-server one is
    // the case that reached production: a client asked for it, got
    // index.html with a 200, and reported a failure at a later step it never
    // reached.
    const res = capturingResponse();

    await serveOAuth(requestWith(path, { headers: CLIENT_ORIGIN }), res);

    expect(res.captured.status).toBe(200);
    expect(JSON.parse(res.captured.body)[field]).toBeTruthy();
  });

  it("404s an unserved path in its namespace instead of leaking it", async () => {
    // The other half of the routing inversion: nginx now proxies the whole
    // /.well-known/ prefix, so an unanticipated spelling arrives here. It has
    // to get a real 404 — falling through to yoga would answer a discovery
    // probe with a GraphQL error, which is a different lie by a different
    // layer. /.well-known/openid-configuration is the live case: the MCP spec
    // lists it as a fallback and this server does not implement it.
    const res = capturingResponse();

    await serveOAuth(
      requestWith("/.well-known/openid-configuration", {
        headers: CLIENT_ORIGIN,
      }),
      res,
    );

    expect(res.captured.status).toBe(404);
    expect(JSON.parse(res.captured.body).error).toBe("not_found");
    // Readable cross-origin like every other answer here, or a browser client
    // sees a network error rather than the refusal.
    expect(res.captured.headers["Access-Control-Allow-Origin"]).toBe("*");
  });

  it("still says 405, not 404, for a served path reached by a bad method", async () => {
    // The distinction is the point: 405 means "right URL, wrong verb", 404
    // means "not an endpoint". Collapsing them would tell a client probing for
    // an optional document that it exists.
    const res = capturingResponse();

    await serveOAuth(
      requestWith("/oauth/token", { method: "GET", headers: CLIENT_ORIGIN }),
      res,
    );

    expect(res.captured.status).toBe(405);
  });

  it("answers a preflight rather than refusing the method", async () => {
    // Every POST here is application/json or form-encoded with headers a
    // browser must be granted, so every one of them is preflighted. Answering
    // OPTIONS with 405 reads to the browser as "preflight failed" and the real
    // request is never sent.
    const res = capturingResponse();

    await serveOAuth(
      requestWith("/oauth/token", {
        method: "OPTIONS",
        headers: CLIENT_ORIGIN,
      }),
      res,
    );

    expect(res.captured.status).toBe(204);
    expect(res.captured.headers["Access-Control-Allow-Methods"]).toContain(
      "POST",
    );
    expect(res.captured.headers["Access-Control-Allow-Headers"]).toContain(
      "Content-Type",
    );
  });

  it("carries the headers on failures too, not only on success", async () => {
    // A client that cannot read *why* it failed is in the same position as one
    // that got no answer, so the error path needs this as much as the happy
    // path does.
    const res = capturingResponse();

    await serveOAuth(
      requestWith("/oauth/token", {
        method: "POST",
        headers: CLIENT_ORIGIN,
        body: "grant_type=password",
      }),
      res,
    );

    expect(res.captured.status).toBe(400);
    expect(res.captured.headers["Access-Control-Allow-Origin"]).toBe("*");
  });

  // A client discards its code on invalid_grant, so only a verdict on the code
  // may say that: a database that is briefly away is not one.
  it.each([
    [new ValidationError("no"), 400, "invalid_grant"],
    [new Error("connection refused"), 500, "server_error"],
  ])("answers %s with %i %s", async (failure, status, code) => {
    const exchange = vi
      .spyOn(oauthService, "exchangeCode")
      .mockRejectedValue(failure);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = capturingResponse();

    await serveOAuth(
      requestWith("/oauth/token", {
        method: "POST",
        headers: {
          ...CLIENT_ORIGIN,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: "grant_type=authorization_code&code=c&client_id=i&redirect_uri=r&code_verifier=v",
      }),
      res,
    );

    expect(res.captured.status).toBe(status);
    expect(JSON.parse(res.captured.body)).toMatchObject({ error: code });
    expect(logged).toHaveBeenCalledTimes(
      failure instanceof DomainError ? 0 : 1,
    );
    exchange.mockRestore();
    logged.mockRestore();
  });

  it("varies on Origin, so a shared cache cannot serve the wrong answer", async () => {
    const res = capturingResponse();

    await serveOAuth(
      requestWith("/.well-known/oauth-authorization-server", {
        headers: CLIENT_ORIGIN,
      }),
      res,
    );

    expect(res.captured.headers.Vary).toBe("Origin");
  });
});

describe("registration with a body that is not client metadata", () => {
  it("reports malformed JSON as the caller's fault, not the server's", async () => {
    // 500 is the class a client retries. Reporting a typo that way turns one
    // bad request into a retry loop instead of a message the caller can act
    // on — and RFC 7591 says a registration error is a 400.
    const res = capturingResponse();

    await serveOAuth(
      requestWith("/oauth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "not json at all",
      }),
      res,
    );

    expect(res.captured.status).toBe(400);
    expect(JSON.parse(res.captured.body).error).toBe("invalid_client_metadata");
  });

  it("refuses a body that parses but is not an object", async () => {
    // `null` and a bare array are valid JSON and then throw on property
    // access, which is the same 500 by a longer route.
    for (const body of ["null", "[1,2,3]", '"a string"', "42"]) {
      const res = capturingResponse();

      await serveOAuth(
        requestWith("/oauth/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        }),
        res,
      );

      expect(res.captured.status, `body: ${body}`).toBe(400);
    }
  });

  it("refuses a body past the cap in a way the client can read", async () => {
    // Over a real socket: the failure was a reset connection, which no
    // in-memory request can show.
    const server = createServer((req, res) => void serveOAuth(req, res));
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );

    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/oauth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: `{"client_name":"${"A".repeat(200_000)}"}`,
      });

      expect(response.status).toBe(413);
      expect(await response.json()).toEqual({
        error: "invalid_request",
        error_description: "Request body is too large.",
      });
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
