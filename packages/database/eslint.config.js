import js from "@eslint/js";
import tseslint from "typescript-eslint";
import { defineConfig, globalIgnores } from "eslint/config";
import { pluginBoundary } from "../../eslint.pluginBoundary.js";

export default defineConfig([
  globalIgnores(["dist", "src/generated"]),
  {
    files: ["**/*.ts"],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  ...pluginBoundary(["src/**/*.ts", "prisma/**/*.ts", "scripts/**/*.ts"]),
]);
