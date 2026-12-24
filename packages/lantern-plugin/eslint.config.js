import js from "@eslint/js";
import globals from "globals";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";
import { defineConfig, globalIgnores } from "eslint/config";
import { pluginIsolation } from "../../eslint.pluginIsolation.js";

export default defineConfig([
  globalIgnores(["dist"]),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      jsxA11y.flatConfigs.recommended,
    ],
    languageOptions: {
      globals: globals.browser,
      parserOptions: {
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Every random outcome in a plugin must flow through onRollDice so it
      // lands in the campaign's shared dice log — the rule AGENTS.md and
      // CREATING_A_PLUGIN.md state repeatedly, enforced here so it stops
      // depending on review vigilance. Non-mechanical randomness (React row
      // keys and the like) uses the Date.now()+sequence scheme instead.
      "no-restricted-properties": [
        "error",
        {
          object: "Math",
          property: "random",
          message:
            "Plugins must not use Math.random(): dice go through " +
            "onRollDice so rolls land in the shared log; row keys use the " +
            "Date.now()+sequence scheme.",
        },
      ],
    },
  },
  ...pluginIsolation(["src/**/*.{ts,tsx}"]),
]);
