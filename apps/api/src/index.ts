import { prisma } from "@campaignos/database";

import { server } from "./graphql/server";
import { attachSubscriptionServer } from "./graphql/websocket";
import { pubSub } from "./graphql/pubsub";
import { createShutdown } from "./graphql/shutdown";

// Overridable so a second stack (the browser e2e suite, a parallel checkout)
// can run beside `pnpm dev` without fighting it for :4000.
const PORT = Number(process.env.PORT) || 4000;

// Subscriptions share this server and this path; they just arrive as a
// WebSocket upgrade rather than as one long-lived POST each. Attached here
// rather than inside graphql/server.ts so that module stays free of a cycle —
// the WebSocket wiring executes through yoga, which server.ts exports.
const wsServer = attachSubscriptionServer(server);

// Below docker's default 10s stop grace period, so the process exits on its
// own terms rather than being SIGKILLed with requests still in flight.
const shutdown = createShutdown({
  server,
  sockets: () => wsServer.clients,
  closePubSub: () => pubSub.close(),
  disconnectDatabase: () => prisma.$disconnect(),
  exit: (code) => process.exit(code),
  timeoutMs: 8_000,
});

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

server.listen(PORT, () => {
  console.log(
    `🚀 CampaignOS GraphQL Server running at http://localhost:${PORT}/graphql`,
  );
});
