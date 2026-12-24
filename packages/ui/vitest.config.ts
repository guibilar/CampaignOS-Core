import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    setupFiles: ["./src/setupTests.ts"],
    globals: true,
    // Vitest 5's default, stated so the intent survives a default change:
    // call history is wiped before every test.
    clearMocks: true,
  },
});
