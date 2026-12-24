/**
 * The infrastructure boundary, as a lint rule.
 *
 * AGENTS.md's second Core Principle is that the domain must not depend on
 * Prisma, GraphQL, Express, React or Next. That property held — and holds —
 * but until this file it held by discipline alone: `eslint.pluginBoundary.js`
 * machine-enforced the *plugin* boundary while the more fundamental one had no
 * rule at all, so one convenient type import in one PR would have ended it
 * with no CI signal.
 *
 * Written as a shared factory for the same reason the plugin boundary is: a
 * rule about drift should not itself be copy-pasted into every package.
 *
 * The domain additionally imports no workspace package. It is the root of the
 * dependency graph — `@campaignos/database` and `apps/api` depend on it, never
 * the reverse — so `@campaignos/*` is banned outright rather than enumerated.
 */
const FORBIDDEN_IN_DOMAIN = [
  {
    group: ["@prisma/client", "@prisma/client/*", "prisma", ".prisma/*"],
    message:
      "The domain must not depend on Prisma. Define a repository interface here and implement it in packages/database.",
  },
  {
    group: ["graphql", "graphql/*", "graphql-yoga", "@graphql-tools/*"],
    message:
      "The domain must not depend on GraphQL. Keep transport concerns in apps/api.",
  },
  {
    group: ["express", "express/*", "fastify", "node:http", "http", "https"],
    message:
      "The domain must not depend on an HTTP server or client. Take what you need as a constructor argument.",
  },
  {
    group: ["react", "react/*", "react-dom", "react-dom/*", "next", "next/*"],
    message: "The domain must not depend on a UI framework.",
  },
  {
    group: ["@campaignos/*"],
    message:
      "The domain is the root of the dependency graph and imports no workspace package.",
  },
];

/**
 * @param {string[]} files - glob patterns the restriction applies to.
 * @returns {import("eslint").Linter.Config[]}
 */
export function domainBoundary(files) {
  return [
    {
      files,
      rules: {
        "no-restricted-imports": "off",
        "@typescript-eslint/no-restricted-imports": [
          "error",
          {
            // `patterns` rather than `paths` so the group globs apply, and
            // with allowTypeImports left off: a type-only import of a Prisma
            // model still couples the domain's shape to the ORM's generated
            // types, which is the coupling this rule exists to prevent.
            patterns: FORBIDDEN_IN_DOMAIN,
          },
        ],
      },
    },
  ];
}
