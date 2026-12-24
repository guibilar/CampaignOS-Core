import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Protocol-level end-to-end suite: boots real API processes (see
 * e2e/harness/servers.ts) against a real Postgres and drives them over HTTP
 * and graphql-ws, exactly as apps/web does. Deliberately NOT part of `test` or
 * `test:unit` — it needs a live Postgres and free ports 4100/4101 — run it
 * with `pnpm --filter @campaignos/api test:e2e`. Files are `*.e2e.ts`, which
 * the default `*.test.ts` include of the other configs never picks up.
 */
export default defineConfig({
  resolve: {
    alias: [
      // Same realm pin as vitest.config.ts.
      {
        find: /^graphql$/,
        replacement: fileURLToPath(import.meta.resolve("graphql")),
      },
    ],
  },
  test: {
    include: ["e2e/**/*.e2e.ts"],
    globalSetup: ["./e2e/harness/globalSetup.ts"],
    // Every file boots servers on the same ports.
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 60_000,
    hookTimeout: 120_000,
    // The suite reports publish→delivery latencies on stdout; keep them.
    silent: false,
  },
});
