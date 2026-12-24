/**
 * Boots the e2e stack and keeps it up until Ctrl+C — for poking at it by
 * hand, or writing a new spec against a live stack:
 *
 *   pnpm --filter web exec tsx e2e/harness/run-stack.ts
 *   E2E_EXTERNAL_STACK=1 pnpm --filter web test:e2e   # in another shell
 */
import { startStack, stopStack, WEB_URL, API_URL } from "./stack";

await startStack();
console.log(`e2e stack up: web ${WEB_URL}  api ${API_URL}`);

const shutdown = async () => {
  await stopStack();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
