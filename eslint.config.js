import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";

// Covers the repo-root config files only. `pnpm lint` runs per package (turbo
// lint), each with its own config; this exists because the pre-commit hook
// runs `eslint --fix` on staged files from the root, which fails outright
// when no root config resolves — so before this, no root-level .js file could
// be committed at all.
//
// apps/ and packages/ are ignored here so a staged file inside one is linted
// by its own package's config rather than twice, under two rule sets.
export default defineConfig([
  globalIgnores(["apps/**", "packages/**", "**/dist/**", "**/node_modules/**"]),
  {
    files: ["*.js"],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
    },
  },
]);
