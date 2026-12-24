import { ServerResponse, type IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { describe, expect, it } from "vitest";

import { applyPublicCors, handlePreflight } from "./cors";

function request(method: string): IncomingMessage {
  return {
    method,
    url: "/mcp",
    headers: {},
    socket: new Socket(),
  } as unknown as IncomingMessage;
}

function response(): ServerResponse & {
  captured: { status: number; headers: Record<string, string> };
} {
  const res = new ServerResponse(request("GET"));
  const captured = { status: 0, headers: {} };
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

  res.end = (() => res) as ServerResponse["end"];

  return Object.assign(res, { captured });
}

describe("applyPublicCors", () => {
  it("exposes WWW-Authenticate, which is where OAuth discovery begins", () => {
    // /mcp's 401 carries resource_metadata in that header. A response header
    // JavaScript cannot read might as well not have been sent, and this is the
    // one that tells a browser client where the authorization server is.
    const res = response();

    applyPublicCors(res);

    expect(res.captured.headers["Access-Control-Expose-Headers"]).toContain(
      "WWW-Authenticate",
    );
  });

  it("does not allow credentials, which is what makes the wildcard safe", () => {
    // The wildcard is only defensible because nothing on these routes trusts a
    // cookie: /mcp reads the Authorization header and refuses the cookie
    // outright, and the OAuth endpoints carry no credential at all. Setting
    // Allow-Credentials here would pair an any-origin policy with an ambient
    // one, which is the combination that hands a logged-in session to any
    // page on the internet. (Browsers reject that pairing, so the real damage
    // would be the day someone "fixed" the wildcard by reflecting Origin.)
    const res = response();

    applyPublicCors(res);

    expect(res.captured.headers["Access-Control-Allow-Origin"]).toBe("*");
    expect(
      res.captured.headers["Access-Control-Allow-Credentials"],
    ).toBeUndefined();
  });
});

describe("handlePreflight", () => {
  it("answers OPTIONS and reports that it did", () => {
    const res = response();

    expect(handlePreflight(request("OPTIONS"), res, "POST, OPTIONS")).toBe(
      true,
    );
    expect(res.captured.status).toBe(204);
    expect(res.captured.headers["Access-Control-Allow-Methods"]).toBe(
      "POST, OPTIONS",
    );
  });

  it("leaves every other method to the router", () => {
    for (const method of ["GET", "POST", "DELETE", "HEAD"]) {
      const res = response();

      expect(handlePreflight(request(method), res, "POST, OPTIONS")).toBe(
        false,
      );
      expect(res.captured.status).toBe(0);
    }
  });

  it("grants the Streamable HTTP transport's own headers", () => {
    // A browser will not send a header it was not granted, and the MCP client
    // sends these on every call. Omitting one turns into a CORS failure whose
    // cause is invisible from the client side.
    const res = response();

    handlePreflight(request("OPTIONS"), res, "POST, OPTIONS");

    const allowed = res.captured.headers["Access-Control-Allow-Headers"];

    expect(allowed).toContain("Authorization");
    expect(allowed).toContain("Mcp-Session-Id");
    expect(allowed).toContain("MCP-Protocol-Version");
  });

  it("caches the preflight, so it is not re-asked on every JSON-RPC call", () => {
    const res = response();

    handlePreflight(request("OPTIONS"), res, "POST, OPTIONS");

    expect(
      Number(res.captured.headers["Access-Control-Max-Age"]),
    ).toBeGreaterThan(0);
  });
});
