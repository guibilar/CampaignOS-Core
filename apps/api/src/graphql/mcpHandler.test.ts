import { describe, expect, it } from "vitest";
import { ServerResponse, type IncomingMessage } from "node:http";
import { Socket } from "node:net";

import { serveMcp } from "./mcpHandler";

function requestWith(
  headers: Record<string, string>,
  method = "POST",
): IncomingMessage {
  return {
    method,
    url: "/mcp",
    headers,
    socket: new Socket(),
  } as unknown as IncomingMessage;
}

/**
 * Captures the response instead of writing it to a socket, so a rejection can
 * be inspected without standing up a listener.
 */
function capturingResponse(): ServerResponse & {
  captured: { status: number; headers: Record<string, string>; body: string };
} {
  const res = new ServerResponse(requestWith({}));
  const captured = { status: 0, headers: {}, body: "" };

  // setHeader as well as writeHead: the CORS layer sets its headers up front
  // and lets whatever writes the status merge them in, so a helper that only
  // watched writeHead would report them as absent.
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

describe("the /mcp credential gate", () => {
  it("refuses a request with no Authorization header", async () => {
    const res = capturingResponse();

    await serveMcp(requestWith({}), res);

    expect(res.captured.status).toBe(401);
    expect(res.captured.headers["WWW-Authenticate"]).toMatch(/^Bearer /);
    expect(JSON.parse(res.captured.body)).toMatchObject({
      jsonrpc: "2.0",
      error: { message: expect.stringContaining("API token") },
    });
  });

  it("refuses a session JWT, which is not what this endpoint takes", async () => {
    // Deliberately not accepted even though it is a valid credential
    // elsewhere: a JWT is an 8-hour, unscoped, full-account session, and the
    // whole point of the API token is that it can be narrower and revoked on
    // its own. Never verified here — it fails on its shape, so a forged one
    // costs no database work.
    const res = capturingResponse();

    await serveMcp(
      requestWith({ authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.e30.sig" }),
      res,
    );

    expect(res.captured.status).toBe(401);
  });

  it("ignores the browser's session cookie entirely", async () => {
    // The reason this endpoint is header-only: a cookie is attached by the
    // browser rather than chosen by the caller, so honouring one would let
    // any page on the internet drive MCP as whoever is logged in.
    const res = capturingResponse();

    await serveMcp(
      requestWith({ cookie: "token=eyJhbGciOiJIUzI1NiJ9.e30.sig" }),
      res,
    );

    expect(res.captured.status).toBe(401);
  });

  it("refuses an Authorization header that is not a bearer token", async () => {
    const res = capturingResponse();

    await serveMcp(requestWith({ authorization: "Basic dXNlcjpwYXNz" }), res);

    expect(res.captured.status).toBe(401);
  });

  it("refuses an empty bearer value", async () => {
    const res = capturingResponse();

    await serveMcp(requestWith({ authorization: "Bearer   " }), res);

    expect(res.captured.status).toBe(401);
  });
});

/**
 * The browser half of this endpoint. Everything above is about which
 * credentials are accepted; this is about whether a browser-based client can
 * see the answer at all — and until these landed, it could not: the preflight
 * was refused with 405, so the real request was never sent.
 */
/*
 * NOT TESTED HERE: the two rate-limit buckets.
 *
 * Authenticated traffic is metered per API token rather than per IP, because a
 * hosted MCP client presents one address for every user behind it — one heavy
 * user throttled the whole deployment, while the same token arriving from
 * several addresses escaped the limit entirely. The IP bucket survives for
 * callers with no usable token, which is what stops an anonymous flood from
 * spending the process's time on token lookups.
 *
 * Neither half is exercised here. The token bucket needs a live token row,
 * which this suite deliberately does not stand up; the IP bucket can only be
 * reached by actually exhausting it, and `rateLimiter` is process-wide with no
 * reset, so a flood test would spend every other test's budget and make this
 * file order-dependent. Covering these properly means an integration test with
 * a real limiter instance injected — worth doing, not worth faking.
 */

describe("cross-origin access to /mcp", () => {
  it("answers a preflight instead of refusing it as a bad method", async () => {
    const res = capturingResponse();

    await serveMcp(
      requestWith({ origin: "https://claude.ai" }, "OPTIONS"),
      res,
    );

    expect(res.captured.status).toBe(204);
    expect(res.captured.headers["Access-Control-Allow-Methods"]).toContain(
      "POST",
    );
    expect(res.captured.headers["Access-Control-Allow-Headers"]).toContain(
      "Authorization",
    );
  });

  it("answers the preflight before spending the caller's rate budget", async () => {
    // A preflight is the browser's question, not the caller's request. If it
    // consumed the same budget, a client would reach its limit in half the
    // calls it thinks it is making — and the failure would look like a bug in
    // the client.
    const res = capturingResponse();

    await serveMcp(requestWith({}, "OPTIONS"), res);

    expect(res.captured.status).toBe(204);
    expect(res.captured.headers["Retry-After"]).toBeUndefined();
  });

  it("makes the 401 and its WWW-Authenticate readable cross-origin", async () => {
    // The load-bearing case. That header carries resource_metadata, which is
    // the first link in the discovery chain leading to consent. Unexposed,
    // fetch() hides it and a browser client has no way to find the
    // authorization server it was just pointed at.
    const res = capturingResponse();

    await serveMcp(requestWith({ origin: "https://claude.ai" }), res);

    expect(res.captured.status).toBe(401);
    expect(res.captured.headers["Access-Control-Allow-Origin"]).toBe("*");
    expect(res.captured.headers["Access-Control-Expose-Headers"]).toContain(
      "WWW-Authenticate",
    );
  });
});
