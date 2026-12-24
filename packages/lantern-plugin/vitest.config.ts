import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    // Component tests opt into jsdom with a `// @vitest-environment` docblock.
    setupFiles: ["./src/setupTests.ts"],
    globals: true,
    clearMocks: true,
    // Real text for `?raw` imports only: the theme tests read the stylesheets.
    css: { include: [/\?raw$/] },
  },
});
