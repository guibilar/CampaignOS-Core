import js from "@eslint/js";
import tseslint from "typescript-eslint";
import { defineConfig, globalIgnores } from "eslint/config";
import { pluginBoundary } from "../../eslint.pluginBoundary.js";

export default defineConfig([
  globalIgnores(["dist"]),
  {
    files: ["**/*.ts"],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  // Core, so no concrete RPG-system plugin may be named here. This server
  // learns what a system defines by asking the API's campaignSystem query,
  // never by importing a plugin.
  ...pluginBoundary(["src/**/*.ts"], []),
]);
