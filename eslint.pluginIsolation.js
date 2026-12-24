/**
 * The plugin boundary, seen from the plugin's side.
 *
 * `eslint.pluginBoundary.js` stops core from importing a concrete plugin. This
 * is the same wall facing the other way: what a plugin package may reach. The
 * two together are what "self-contained" means — a plugin is its own code plus
 * the contracts in @campaignos/plugin-sdk, and nothing else of the host's.
 *
 * Until this file that half held by discipline alone. CREATING_A_PLUGIN.md says
 * a plugin must never import @campaignos/database or a Prisma client, and
 * nothing failed when one did — the first sign would have been a dependency
 * cycle (plugin-runtime imports the plugins, database imports plugin-runtime)
 * surfacing as an undefined import at boot.
 *
 * Allowed, and therefore not listed: @campaignos/plugin-sdk (the contract),
 * @campaignos/domain (framework-free value types and errors the SDK's own
 * signatures are written in) and @campaignos/ui (the shared component kit, for
 * a plugin's browser-only `ui/` half).
 */
const FORBIDDEN_IN_PLUGIN = [
  {
    group: ["@campaignos/*-plugin", "@campaignos/*-plugin/*"],
    message:
      "A plugin must not import another plugin (and reaches its own code by " +
      "relative path). Shared behaviour belongs in @campaignos/plugin-sdk.",
  },
  {
    group: ["@campaignos/plugin-runtime", "@campaignos/plugin-runtime/*"],
    message:
      "plugin-runtime imports the plugins, so a plugin importing it closes a " +
      "cycle. Take what you need from the host as a port in plugin-sdk.",
  },
  {
    group: [
      "@campaignos/database",
      "@campaignos/database/*",
      "@prisma/client",
      "@prisma/client/*",
      "prisma",
      ".prisma/*",
    ],
    message:
      "A plugin never touches persistence directly. Use the PluginStateStore " +
      "and read ports the host passes to Plugin.stateHandlers.",
  },
  {
    group: [
      "@campaignos/api",
      "@campaignos/api/*",
      "@campaignos/mcp-server",
      "@campaignos/mcp-server/*",
      "graphql",
      "graphql/*",
      "graphql-yoga",
      "urql",
      "@urql/*",
    ],
    message:
      "A plugin does not speak to the API or its transport. The host hands a " +
      "UI slot the callbacks it needs (onRollDice, onSaveEntity, ...).",
  },
  {
    // A workspace-relative path reaches the same code without a package name.
    // From inside `src/`, a sibling package is `../../<name>/src/...`, which
    // names neither `packages` nor the package scope — but always a `src`
    // segment, which no import within one package's own `src/` ever has.
    group: ["**/apps/**", "**/packages/**", "**/src/**", "**/src"],
    message:
      "A plugin must not reach outside its own package by relative path.",
  },
];

/**
 * @param {string[]} files - glob patterns the restriction applies to.
 * @returns {import("eslint").Linter.Config[]}
 */
export function pluginIsolation(files) {
  return [
    {
      files,
      rules: {
        // The base rule and the TS-aware one conflict; only the latter sees
        // `import type`, which is still a compile-time coupling.
        "no-restricted-imports": "off",
        "@typescript-eslint/no-restricted-imports": [
          "error",
          { patterns: FORBIDDEN_IN_PLUGIN },
        ],
        // A computed specifier walks past every pattern above.
        "no-restricted-syntax": [
          "error",
          {
            selector: "ImportExpression > TemplateLiteral",
            message: "A plugin must not build an import specifier dynamically.",
          },
        ],
      },
    },
  ];
}
