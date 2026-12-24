import { defineConfig } from "@playwright/test";

/**
 * Browser e2e suite: real Chromium against the real API + web app, booted by
 * e2e/harness/global-setup.ts on isolated ports and a throwaway database.
 * Not part of `test`/`test:unit` or turbo — run with `pnpm --filter web
 * test:e2e`. See AGENTS.md's Testing section.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.e2e\.ts$/,
  globalSetup: "./e2e/harness/global-setup.ts",
  // One worker: the suite shares one API process, and the resilience spec
  // restarts it.
  workers: 1,
  fullyParallel: false,
  timeout: 180_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  outputDir: "./e2e/.results",
  use: {
    baseURL: `http://localhost:${process.env.E2E_WEB_PORT ?? 5273}`,
    actionTimeout: 15_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    ...(process.env.E2E_CHROMIUM
      ? { launchOptions: { executablePath: process.env.E2E_CHROMIUM } }
      : {}),
  },
});
