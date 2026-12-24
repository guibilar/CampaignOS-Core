import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [
      // graphql 17 publishes a separate `development` build, and Vite's
      // resolver picks it for source files while graphql-yoga, loaded by
      // Node, gets the production one — two realms, so every query fails
      // validation with "Cannot use GraphQLNonNull from another module".
      // Pin source imports to the file Node itself resolves.
      {
        find: /^graphql$/,
        replacement: fileURLToPath(import.meta.resolve("graphql")),
      },
    ],
  },
  test: {
    setupFiles: ["./vitest.setup.ts"],
    // Vitest 5's default, stated so the intent survives a default change:
    // call history is wiped before every test.
    clearMocks: true,
  },
});
