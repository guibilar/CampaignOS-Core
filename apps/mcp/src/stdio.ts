#!/usr/bin/env -S npx tsx
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createCampaignOSServer } from "@campaignos/mcp-server";

import { ConfigError, readConfig } from "./config";

/**
 * The local mode: one process, one user, launched by an AI client rather
 * than by a person. Nothing listens on a port and the credential never
 * leaves this machine.
 *
 * Everything written for a human goes to stderr. stdout is the MCP transport
 * — a stray console.log there corrupts the protocol stream, which surfaces
 * in the client as an unhelpful "server disconnected".
 */
async function main(): Promise<void> {
  const config = readConfig(process.env);

  const server = createCampaignOSServer({
    apiUrl: config.apiUrl,
    token: config.token,
    allowedRoots: config.allowedRoots,
    allowRemoteImages: config.allowRemoteImages,
    allowedImageHosts: config.allowedImageHosts,
  });

  await server.connect(new StdioServerTransport());
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);

  process.stderr.write(
    error instanceof ConfigError
      ? `campaignos-mcp: ${message}\n`
      : `campaignos-mcp: failed to start: ${message}\n`,
  );
  process.exit(1);
});
