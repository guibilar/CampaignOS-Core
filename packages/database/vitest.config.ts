import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    setupFiles: ["./vitest.setup.ts"],
    // Vitest 5's default, stated so the intent survives a default change:
    // call history is wiped before every test.
    clearMocks: true,
  },
});
