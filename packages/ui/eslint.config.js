// For more info, see https://github.com/storybookjs/eslint-plugin-storybook#configuration-flat-config-format
import storybook from "eslint-plugin-storybook";

import js from "@eslint/js";
import globals from "globals";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";
import { defineConfig, globalIgnores } from "eslint/config";
import { pluginBoundary } from "../../eslint.pluginBoundary.js";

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
      // The repo-wide dice rule, carried here for completeness alongside
      // apps/web's and lantern-plugin's copies: a random outcome that skips the
      // rollDice mutation never lands in the campaign's shared log. Nothing
      // in a component library should want randomness at all, which is
      // rather the point of it being cheap to ban.
      "no-restricted-properties": [
        "error",
        {
          object: "Math",
          property: "random",
          message:
            "Dice must go through the rollDice mutation so rolls land in " +
            "the campaign's shared log; ids use a caller-supplied value.",
        },
      ],
    },
  },
  {
    // Test fixtures are minimal scaffolding, never shipped markup: the
    // Window/focusTrap suites pass autoFocus because that is the very API
    // under test, and build bare interactive divs to exercise the trap.
    files: ["**/*.test.{ts,tsx}"],
    rules: {
      "jsx-a11y/no-autofocus": "off",
      "jsx-a11y/no-static-element-interactions": "off",
    },
  },
  ...storybook.configs["flat/recommended"],
  ...pluginBoundary(["src/**/*.{ts,tsx}"]),
]);
