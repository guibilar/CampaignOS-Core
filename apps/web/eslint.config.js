import js from "@eslint/js";
import globals from "globals";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";
import { defineConfig, globalIgnores } from "eslint/config";
import { pluginBoundary } from "../../eslint.pluginBoundary.js";

export default defineConfig([
  globalIgnores(["dist", "src/gql"]),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      jsxA11y.flatConfigs.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
      parserOptions: {
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // `role` on a custom component here is almost always the campaign
      // role prop ("OWNER"/"PLAYER"...), not an ARIA role — only real DOM
      // elements carry ARIA in this codebase.
      "jsx-a11y/aria-role": ["error", { ignoreNonDOM: true }],
      // Labels routinely wrap the design system's field components, which
      // the rule can't see through to the native control inside.
      "jsx-a11y/label-has-associated-control": [
        "error",
        {
          controlComponents: [
            "Input",
            "Textarea",
            "Select",
            "Checkbox",
            "Combobox",
            "SearchInput",
          ],
        },
      ],
      // Every autoFocus in this app is on an inline editor mounted by an
      // explicit user action (rename fields, edit-in-place drafts) or a
      // window the user just opened — moving focus there IS the accessible
      // behavior. The page-load focus stealing the rule targets can't
      // happen in a windowed shell with no autofocused route-level markup.
      "jsx-a11y/no-autofocus": "off",
      // The same ban lantern-plugin's config carries, for the same reason and
      // stated in the same places (AGENTS.md, CREATING_A_PLUGIN.md): a random
      // outcome that doesn't go through the rollDice mutation never reaches
      // the campaign's shared log, so the table sees a result nobody can
      // check. Core is where the composer and the quick-roll strips live, so
      // it needs the rule as much as a plugin does. Non-mechanical randomness
      // (React row keys) uses the Date.now()+sequence scheme instead.
      "no-restricted-properties": [
        "error",
        {
          object: "Math",
          property: "random",
          message:
            "Dice must go through the rollDice mutation so rolls land in " +
            "the campaign's shared log; row keys use the Date.now()+sequence " +
            "scheme.",
        },
      ],
      // The desktop-shortcuts strip is the ARIA toolbar pattern on a <ul>
      // with role="none" items and a roving tabindex; the rule's default
      // allowlist for <ul> stops at the composite-widget roles below.
      "jsx-a11y/no-noninteractive-element-to-interactive-role": [
        "error",
        {
          // Explorer's folder tree is the ARIA tree pattern, where the rows
          // are the <li>s themselves: a treeitem may not contain a focusable
          // element, so the button each row used to be had to go — which is
          // also what took the tree from 32 tab stops down to one.
          li: ["treeitem"],
          ul: [
            "listbox",
            "menu",
            "menubar",
            "radiogroup",
            "tablist",
            "tree",
            "treegrid",
            "toolbar",
          ],
        },
      ],
    },
  },
  ...pluginBoundary(["src/**/*.{ts,tsx}"], ["src/lib/knownPluginModules.ts"]),
]);
