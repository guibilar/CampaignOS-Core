import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";

import { createCampaignOSServer, SERVER_INSTRUCTIONS } from "./server";

/**
 * Drives the server over a real MCP session.
 *
 * Everything else in this package tests the handlers directly, which cannot
 * catch a registration mistake: a resource whose template never got attached,
 * a prompt whose arguments do not survive being turned into JSON Schema, a
 * capability the server forgot to advertise. Those only show up once a client
 * is actually talking to it — in production, that client is somebody's AI app.
 */
const CAMPAIGNS = [{ id: "c1", name: "Ashfall", description: "Ash and salt." }];

function fakeApi(): typeof fetch {
  const responses: Record<string, unknown> = {
    McpListCampaigns: { campaigns: CAMPAIGNS },
    McpCampaignOverview: {
      campaign: { id: "c1", name: "Ashfall" },
      sessions: [{ id: "s1", sessionNumber: 1 }],
      campaignTags: [],
    },
    McpListEntityDigest: { entities: [{ id: "e1", name: "Marla" }] },
    McpGetEntity: {
      entity: { id: "e1", campaignId: "c1", name: "Marla", type: "NPC" },
    },
    McpGetSession: {
      session: { id: "s1", campaignId: "c1", sessionNumber: 1 },
      eventsBySession: [],
    },
    McpListRelationships: { relationships: [] },
  };

  return (async (_url: string, init: { body: string }) => {
    const { query } = JSON.parse(init.body) as { query: string };
    const match = Object.entries(responses).find(([key]) =>
      query.includes(key),
    );

    return {
      ok: true,
      status: 200,
      async json() {
        return { data: match?.[1] ?? {} };
      },
    };
  }) as unknown as typeof fetch;
}

async function connectedClient(): Promise<Client> {
  const server = createCampaignOSServer({
    apiUrl: "http://localhost:4000/graphql",
    token: "sfp_test",
    // Required rather than defaulted — see CreateServerOptions. It used to
    // default to true, which handed back the fail-open that
    // ResolveImageOptions.allowRemote is deliberately required to prevent.
    allowRemoteImages: false,
    fetchImpl: fakeApi(),
  });

  const client = new Client({ name: "test", version: "1.0.0" });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();

  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  return client;
}

describe("a live MCP session", () => {
  it("does not advertise upload tools when no image source is enabled", async () => {
    const client = await connectedClient();
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);

    expect(names).toHaveLength(25);
    expect(names).not.toContain("upload_entity_image");
    expect(names).toContain("create_entity");
  });

  it("advertises tools, resources and prompts", async () => {
    const client = await connectedClient();

    expect(client.getServerCapabilities()).toMatchObject({
      tools: expect.anything(),
      resources: expect.anything(),
      prompts: expect.anything(),
    });
  });

  it("hands the model the visibility rules before any tool is called", async () => {
    // These live in the instructions rather than only on the tools because
    // the audience decision happens before a tool is chosen. Asserted through
    // a real session so a refactor that drops the field is caught here.
    const client = await connectedClient();
    const instructions = client.getInstructions() ?? "";

    expect(instructions).toBe(SERVER_INSTRUCTIONS);
    expect(instructions).toMatch(/A new entity is PUBLIC/);
    expect(instructions).toMatch(/A new note is SHARED/);
    expect(instructions).toMatch(/A new timeline event is PUBLIC/);
    expect(instructions).toMatch(
      /Events take only PUBLIC or STORYTELLER — there is no PRIVATE level for them/,
    );
    expect(instructions).toMatch(/visibility PRIVATE/);
    expect(instructions).toMatch(/split it rather than blurring it/);
  });

  it("lists the five resource templates", async () => {
    const client = await connectedClient();
    const { resourceTemplates } = await client.listResourceTemplates();

    expect(resourceTemplates.map((template) => template.name)).toEqual([
      "campaign",
      "entity",
      "note",
      "session",
      "event",
    ]);
  });

  it("enumerates the caller's campaigns as concrete resources", async () => {
    const client = await connectedClient();
    const { resources } = await client.listResources();

    expect(resources).toEqual([
      expect.objectContaining({
        uri: "campaign://campaign/c1",
        name: "Ashfall",
      }),
    ]);
  });

  it("reads a record back at its URI", async () => {
    const client = await connectedClient();
    const result = await client.readResource({
      uri: "campaign://campaign/c1/entity/e1",
    });
    const [content] = result.contents as Array<{ text: string }>;

    expect(result.contents[0]).toMatchObject({
      uri: "campaign://campaign/c1/entity/e1",
      mimeType: "application/json",
    });
    expect(JSON.parse(content.text)).toMatchObject({
      name: "Marla",
      uri: "campaign://campaign/c1/entity/e1",
    });
  });

  it("refuses a URI whose campaign disagrees with the record", async () => {
    const client = await connectedClient();

    await expect(
      client.readResource({
        uri: "campaign://campaign/OTHER/entity/e1",
      }),
    ).rejects.toThrow(/different campaign/);
  });

  it("lists the four prompts with their arguments", async () => {
    const client = await connectedClient();
    const { prompts } = await client.listPrompts();

    expect(prompts.map((prompt) => prompt.name)).toEqual([
      "prep-session",
      "recap-session",
      "npc-from-brief",
      "whats-changed-since",
    ]);

    const recap = prompts.find((prompt) => prompt.name === "recap-session");

    expect(recap?.arguments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "sessionId", required: true }),
        expect.objectContaining({ name: "audience", required: false }),
      ]),
    );
  });

  it("renders a prompt with real campaign data attached", async () => {
    const client = await connectedClient();
    const result = await client.getPrompt({
      name: "prep-session",
      arguments: { campaignId: "c1" },
    });

    const attached = result.messages.filter(
      (message) => message.content.type === "resource",
    );

    expect(
      attached.map(
        (message) =>
          (message.content as { resource: { uri: string } }).resource.uri,
      ),
    ).toEqual(["campaign://campaign/c1", "campaign://campaign/c1/session/s1"]);
  });

  it("returns structured content alongside the JSON text", async () => {
    // The text block stays authoritative — a host that ignores
    // structuredContent, and a model reading the transcript, see exactly what
    // they saw before. This is additive: a host that understands it no longer
    // has to re-parse prose to get at the payload.
    const client = await connectedClient();
    const result = (await client.callTool({
      name: "get_entity",
      arguments: { id: "e1" },
    })) as {
      content: Array<{ type: string; text?: string }>;
      structuredContent?: Record<string, unknown>;
    };

    expect(result.structuredContent).toMatchObject({
      id: "e1",
      name: "Marla",
      uri: "campaign://campaign/c1/entity/e1",
    });

    const text = result.content.find((block) => block.type === "text")?.text;

    expect(JSON.parse(text!)).toEqual(result.structuredContent);
  });

  it("flags a missing record as an error rather than a payload saying 'error'", async () => {
    const client = await connectedClient();
    const result = (await client.callTool({
      name: "get_note",
      arguments: { id: "nope" },
    })) as {
      isError?: boolean;
      content: Array<{ type: string; text?: string }>;
    };

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("No such note");
  });

  it("returns a resource_link alongside a detail tool's JSON", async () => {
    const client = await connectedClient();
    const result = (await client.callTool({
      name: "get_entity",
      arguments: { id: "e1" },
    })) as { content: Array<{ type: string; uri?: string }> };

    expect(result.content.map((block) => block.type)).toEqual([
      "text",
      "resource_link",
    ]);
    expect(result.content[1].uri).toBe("campaign://campaign/c1/entity/e1");
  });

  it("completes campaignId for a host filling in a template", async () => {
    const client = await connectedClient();
    const result = await client.complete({
      ref: { type: "ref/resource", uri: "campaign://campaign/{campaignId}" },
      argument: { name: "campaignId", value: "" },
    });

    expect(result.completion.values).toEqual(["c1"]);
  });
});
