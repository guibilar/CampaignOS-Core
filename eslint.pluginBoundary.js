/**
 * Shared ESLint block banning core packages from importing a concrete
 * RPG-system plugin.
 *
 * The engine is meant to be system-agnostic: a plugin implements
 * @campaignos/plugin-sdk's contracts, and core reaches them through
 * @campaignos/plugin-runtime's registry. An import of `@campaignos/*-plugin`
 * from core is how that stops being true — it is what let one game's combat
 * service live in apps/api and its initiative rule run inside apps/web's
 * "generic" Combat window.
 *
 * Shared from the repo root rather than copied into each package's config,
 * since a rule about drift should not itself be seven files that can drift.
 * `@campaignos/plugin-sdk` and `@campaignos/plugin-runtime` do not match the
 * pattern, so the sanctioned route is unaffected.
 *
 * Two files are exempt, each with the constraint that forces it written down
 * beside it: plugin-runtime's knownPlugins.ts (the static registration list,
 * pending the compiler) and apps/web's knownPluginModules.ts (a plugin's
 * browser-only subpaths, which cannot hang off the eagerly-imported Plugin
 * object without dragging JSX into the server's dependency graph).
 */
export const pluginBoundaryRules = {
  // The base rule and the TS-aware one conflict; only the latter understands
  // `import type`, which this bans too — a type-only import is still a
  // compile-time coupling to one game system.
  "no-restricted-imports": "off",
  "@typescript-eslint/no-restricted-imports": [
    "error",
    {
      patterns: [
        {
          group: ["@campaignos/*-plugin", "@campaignos/*-plugin/*"],
          message:
            "Core must not import a concrete RPG-system plugin. Declare an " +
            "extension point in @campaignos/plugin-sdk and resolve it " +
            "through @campaignos/plugin-runtime's KNOWN_PLUGINS instead.",
        },
        {
          // A workspace-relative path reaches the same code without the
          // package name, so the pattern above never sees it.
          group: ["**/*-plugin/src/**", "**/*-plugin/src"],
          message:
            "Core must not deep-import a plugin package by relative path — " +
            "that is the same coupling @campaignos/*-plugin bans, minus the " +
            "package name.",
        },
      ],
    },
  ],
  // `no-restricted-imports` only matches string-literal specifiers, so a
  // computed dynamic import — import(`@campaignos/${id}-plugin`) — sails
  // through it (and through the pluginBoundary.test.ts regexes, which also
  // want a literal). Ban the construction outright: core has no legitimate
  // computed import whose target could be a plugin.
  "no-restricted-syntax": [
    "error",
    {
      selector: "ImportExpression > TemplateLiteral",
      message:
        "Core must not build an import specifier dynamically — a computed " +
        "path can name a concrete plugin without tripping the " +
        "plugin-boundary import ban. Import through " +
        "@campaignos/plugin-runtime's registry instead.",
    },
  ],
};

/**
 * @param {string[]} files - glob(s) the ban applies to.
 * @param {string[]} [allowFiles] - the sanctioned wiring points, if any.
 */
export function pluginBoundary(files, allowFiles = []) {
  return [
    { files, rules: pluginBoundaryRules },
    ...(allowFiles.length
      ? [
          {
            files: allowFiles,
            rules: { "@typescript-eslint/no-restricted-imports": "off" },
          },
        ]
      : []),
  ];
}
