import { startStack, stopStack } from "./stack";

export default async function globalSetup() {
  // E2E_EXTERNAL_STACK=1: a stack is already up (e2e/harness/run-stack.ts).
  if (process.env.E2E_EXTERNAL_STACK) return;
  await startStack();
  return async () => {
    await stopStack();
  };
}
