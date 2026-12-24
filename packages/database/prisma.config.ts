import "dotenv/config";
import { defineConfig, env } from "prisma/config";

export default defineConfig({
  // A folder, not a single file: recursively searched for *.prisma files so
  // a plugin package (e.g. @campaignos/lantern-plugin) can own its own model
  // definitions without them living in this core package. See
  // scripts/syncPluginSchemas.ts for how a plugin's prisma/ directory gets
  // copied in here before generate/migrate run.
  schema: "./prisma/schema",
  migrations: {
    path: "./prisma/migrations",
  },
  datasource: {
    url: env("DATABASE_URL"),
  },
});
