import { describe, expect, it } from "vitest";
import type { IncomingMessage } from "node:http";

import { bearerFrom, isMcpRequest } from "./mcpRequest";

function requestWith(headers: Record<string, string>): IncomingMessage {
  return { headers } as unknown as IncomingMessage;
}

describe("isMcpRequest", () => {
  it("matches the endpoint and its trailing-slash and query forms", () => {
    expect(isMcpRequest("/mcp")).toBe(true);
    expect(isMcpRequest("/mcp/")).toBe(true);
    expect(isMcpRequest("/mcp?session=1")).toBe(true);
  });

  it("does not match a path that merely starts the same way", () => {
    // A prefix match here would hand /mcpanything to the MCP transport, and
    // any future route under a similar name with it.
    expect(isMcpRequest("/mcp-admin")).toBe(false);
    expect(isMcpRequest("/mcpx")).toBe(false);
    expect(isMcpRequest("/graphql")).toBe(false);
    expect(isMcpRequest("/uploads/entity/1/a.png")).toBe(false);
  });
});

describe("bearerFrom", () => {
  it("reads a bearer token out of the Authorization header", () => {
    expect(bearerFrom(requestWith({ authorization: "Bearer sfp_abc" }))).toBe(
      "sfp_abc",
    );
  });

  it("is case-insensitive about the scheme, as HTTP requires", () => {
    expect(bearerFrom(requestWith({ authorization: "bearer sfp_abc" }))).toBe(
      "sfp_abc",
    );
  });

  it("ignores the browser's session cookie entirely", () => {
    // The reason this endpoint is header-only: a cookie is attached by the
    // browser rather than chosen by the caller, so honouring one would let any
    // page on the internet drive MCP as whoever is logged in.
    expect(bearerFrom(requestWith({ cookie: "token=abc" }))).toBeNull();
  });

  it("refuses a non-bearer scheme and an empty value", () => {
    expect(bearerFrom(requestWith({ authorization: "Basic abc" }))).toBeNull();
    expect(bearerFrom(requestWith({ authorization: "Bearer   " }))).toBeNull();
    expect(bearerFrom(requestWith({}))).toBeNull();
  });
});
