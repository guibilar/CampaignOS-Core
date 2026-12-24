import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

/*
 * The authenticated half of /mcp: what happens to a request whose credential
 * is good. The credential lookups and the tool surface are replaced — the
 * first so no token row is needed, the second with one counting tool so a test
 * can see exactly how many tool calls a request ran. The SDK transport, the
 * body handling and the method gate are the real ones, over a real socket.
 */

const toolCalls = { count: 0 };

vi.mock("@campaignos/database", () => ({
  PrismaUserRepository: class {
    findById = async () => ({ isBanned: () => false, isDeleted: () => false });
  },
}));

vi.mock("../modules/apiToken/infrastructure/PrismaApiTokenRepository", () => ({
  PrismaApiTokenRepository: class {},
}));

vi.mock("../modules/apiToken/application/ApiTokenService", () => ({
  API_TOKEN_PREFIX: "sfp_",
  OAUTH_TOKEN_PREFIX: "sfo_",
  ApiTokenService: class {
    verifyToken = async () => ({
      UserId: "user-1",
      Id: { toString: () => `token-${Math.random()}` },
    });
  },
}));

vi.mock("./inProcessFetch", () => ({
  INTERNAL_GRAPHQL_URL: "http://internal/graphql",
  createInProcessFetch: () => fetch,
}));

vi.mock("@campaignos/mcp-server", () => ({
  createCampaignOSServer: () => {
    const server = new McpServer({ name: "test", version: "1.0.0" });

    server.registerTool("ping", { description: "ping" }, async () => {
      toolCalls.count += 1;

      return { content: [{ type: "text", text: "pong" }] };
    });

    return server;
  },
}));

const { serveMcp, MAX_MCP_REQUEST_BYTES } = await import("./mcpHandler");

const TOKEN = `sfp_${"a".repeat(43)}`;

let server: Server;
let port: number;

beforeAll(async () => {
  server = createServer((req, res) => {
    serveMcp(req, res).catch(() => {
      if (!res.headersSent) {
        res.writeHead(500);
      }
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  toolCalls.count = 0;
});

interface Answer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/**
 * One raw request. `chunks` is written piecewise with no Content-Length, so
 * Node frames it as Transfer-Encoding: chunked.
 */
function send(options: {
  method?: string;
  body?: string;
  chunks?: Buffer[];
  headers?: Record<string, string>;
}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path: "/mcp",
        method: options.method ?? "POST",
        headers: {
          authorization: `Bearer ${TOKEN}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(options.body !== undefined
            ? { "content-length": String(Buffer.byteLength(options.body)) }
            : {}),
          ...options.headers,
        },
      },
      (res) => {
        const parts: Buffer[] = [];
        res.on("data", (part: Buffer) => parts.push(part));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(parts).toString("utf8"),
          }),
        );
      },
    );

    // A refused upload is cut off mid-write; the answer has already arrived.
    req.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "ECONNRESET" && error.code !== "EPIPE") {
        reject(error);
      }
    });

    if (options.chunks) {
      for (const chunk of options.chunks) {
        req.write(chunk);
      }
      req.end();
    } else {
      req.end(options.body);
    }
  });
}

const callPing = (id: number) => ({
  jsonrpc: "2.0",
  id,
  method: "tools/call",
  params: { name: "ping", arguments: {} },
});

describe("an authenticated /mcp request", () => {
  it("runs a single JSON-RPC message", async () => {
    const answer = await send({ body: JSON.stringify(callPing(1)) });

    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body)).toMatchObject({
      id: 1,
      result: { content: [{ type: "text", text: "pong" }] },
    });
    expect(toolCalls.count).toBe(1);
  });

  it("refuses a JSON-RPC batch without running any of it", async () => {
    // One HTTP request is one rate-limit unit; a batch would let it run as
    // many tool calls as fit in the body.
    const batch = Array.from({ length: 50 }, (_, i) => callPing(i));
    const answer = await send({ body: JSON.stringify(batch) });

    expect(answer.status).toBe(400);
    expect(JSON.parse(answer.body)).toMatchObject({
      jsonrpc: "2.0",
      error: { code: -32600 },
    });
    expect(toolCalls.count).toBe(0);
  });

  it("answers malformed JSON with a parse error", async () => {
    const answer = await send({ body: "{not json" });

    expect(answer.status).toBe(400);
    expect(JSON.parse(answer.body)).toMatchObject({ error: { code: -32700 } });
  });

  it("refuses a declared body over the cap before reading it", async () => {
    const answer = await send({
      body: " ".repeat(MAX_MCP_REQUEST_BYTES + 1),
    });

    expect(answer.status).toBe(413);
    expect(toolCalls.count).toBe(0);
  });

  it("refuses a chunked body over the cap, which declares no length", async () => {
    const chunk = Buffer.alloc(256 * 1024, 0x20);
    const chunks = Array.from(
      { length: Math.ceil(MAX_MCP_REQUEST_BYTES / chunk.length) + 2 },
      () => chunk,
    );

    const answer = await send({ chunks });

    expect(answer.status).toBe(413);
    expect(toolCalls.count).toBe(0);
  });

  it("still accepts a chunked body under the cap", async () => {
    const answer = await send({
      chunks: [Buffer.from(JSON.stringify(callPing(7)))],
    });

    expect(answer.status).toBe(200);
    expect(toolCalls.count).toBe(1);
  });

  it.each(["GET", "DELETE", "PUT"])(
    "answers %s with 405 rather than opening a stream",
    async (method) => {
      const answer = await send({ method });

      expect(answer.status).toBe(405);
      expect(answer.headers.allow).toBe("POST");
    },
  );

  it("no longer advertises GET or DELETE in the preflight", async () => {
    const answer = await send({
      method: "OPTIONS",
      headers: { origin: "https://claude.ai" },
    });

    expect(answer.status).toBe(204);
    expect(answer.headers["access-control-allow-methods"]).toBe(
      "POST, OPTIONS",
    );
  });
});
