import js from "@eslint/js";
import tseslint from "typescript-eslint";
import { defineConfig, globalIgnores } from "eslint/config";
import { pluginBoundary } from "../../eslint.pluginBoundary.js";
import { domainBoundary } from "../../eslint.domainBoundary.js";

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
  ...pluginBoundary(["src/**/*.ts"]),
  // Covers tests too — vitest is not restricted, and a test reaching for
  // Prisma or GraphQL would mean the domain had grown a dependency on one.
  ...domainBoundary(["src/**/*.ts"]),
]);
