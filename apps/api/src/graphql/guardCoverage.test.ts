import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { globSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { schema } from "./schema";

/**
 * AGENTS.md states the rule plainly: "Treat any resolver missing one of these
 * guards as a bug, not an accepted gap." Until this test, nothing enforced it
 * — `withExecutionBudget` and `useApiTokenScope` are both applied centrally so
 * a new module cannot forget them, while the most security-relevant rule in
 * the repo relied on 30 modules each remembering a line.
 *
 * Reads the resolver *sources* rather than the schema's resolver functions,
 * because `withExecutionBudget` wraps every field — stringifying the schema's
 * copy yields the wrapper, not the module's code.
 *
 * Deliberately crude: it looks for a `require*` call in the field's body. It
 * cannot prove the guard is the *right* one, and it cannot see through a
 * helper. What it does is turn "somebody forgot entirely" from undetectable
 * into a red build, which is the failure mode that matters.
 *
 * A field belongs in DELEGATES_TO only if its guard genuinely lives one call
 * away, and in INTENTIONALLY_PUBLIC only if it is meant to be reachable with
 * no session. Adding to either list is a decision; this keeps it a visible one.
 */

/** Reachable without authentication, each for a stated reason. */
const INTENTIONALLY_PUBLIC: Record<string, string> = {
  login: "issues a session; rate-limited, with a calibrated response floor",
  registerUser: "invite-gated, rate-limited",
  logout: "must succeed for a caller with no live session",
  me: "resolves context.currentUser or null",
  requestPasswordReset: "rate-limited; deliberately no existence oracle",
  resetPassword: "the token is the credential",
  adminInviteByToken: "the token is the credential; thin preview only",
  campaignInviteByToken: "the token is the credential; thin preview only",
  confirmEmailChange: "the token is the credential",
};

/** Guarded one call in, by a helper in the same module. */
const DELEGATES_TO: Record<string, string> = {
  updateCampaignTimer: "mutateTimer -> requireTimerManager",
  startCampaignTimer: "mutateTimer -> requireTimerManager",
  pauseCampaignTimer: "mutateTimer -> requireTimerManager",
  resetCampaignTimer: "mutateTimer -> requireTimerManager",
  advanceCampaignTimerRound: "mutateTimer -> requireTimerManager",
  campaignChatMessage: "subscribeToCampaignChat -> requireCampaignMember",
  campaignChatMessageChanged:
    "subscribeToCampaignChat -> requireCampaignMember",
};

const GUARD_CALL = /require[A-Z]\w*\s*\(/;
const ROOT_EXPORT = /export const (\w+)\s*=\s*\{/g;

const modulesDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "modules",
);

/**
 * The field name an entry declares, or null.
 *
 * Leading comments are stripped first: most fields in this codebase are
 * introduced by a comment explaining their guard, and matching the name
 * straight off the entry body silently skipped every one of them.
 */
function entryName(body: string): string | null {
  // The inner \s* matters: fields are routinely introduced by several
  // indented `//` lines, and a pattern that only allowed a newline between
  // them stopped at the first one and found no name at all.
  const code = body
    .replace(/^(?:\s*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/))*\s*/, "")
    .trimStart();

  return code.match(/^(\w+)\s*[:(]/)?.[1] ?? null;
}

/**
 * Splits an object literal's top-level entries into `{ name, body }`, tracking
 * brace/paren/bracket depth and skipping over strings, template literals and
 * comments so a `}` inside any of them does not end an entry early.
 */
function topLevelEntries(source: string, open: number): Map<string, string> {
  const entries = new Map<string, string>();
  let depth = 0;
  let entryStart = open + 1;

  for (let i = open; i < source.length; i++) {
    const ch = source[i];
    const rest = source.slice(i, i + 2);

    if (rest === "//") {
      i = source.indexOf("\n", i);
      if (i === -1) break;
      continue;
    }
    if (rest === "/*") {
      i = source.indexOf("*/", i) + 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      for (i++; i < source.length; i++) {
        if (source[i] === "\\") i++;
        else if (source[i] === ch) break;
      }
      continue;
    }

    if (ch === "{" || ch === "(" || ch === "[") depth++;
    else if (ch === "}" || ch === ")" || ch === "]") {
      depth--;
      if (depth === 0) {
        const body = source.slice(entryStart, i);
        const name = entryName(body);
        if (name) entries.set(name, body);
        return entries;
      }
    } else if (ch === "," && depth === 1) {
      const body = source.slice(entryStart, i);
      const name = entryName(body);
      if (name) entries.set(name, body);
      entryStart = i + 1;
    }
  }

  return entries;
}

function collectResolverFields(): Map<string, string> {
  const fields = new Map<string, string>();
  const files = globSync("*/graphql/resolvers/*.ts", { cwd: modulesDir })
    .filter((file) => !file.endsWith(".test.ts"))
    .map((file) => join(modulesDir, file));

  for (const file of files) {
    const source = readFileSync(file, "utf-8");

    for (const match of source.matchAll(ROOT_EXPORT)) {
      const exportName = match[1];

      // Root types only. Type-level field resolvers (Entity, Note, …) inherit
      // their authorization from whatever produced the parent object.
      if (!/^(Query|Mutation|Subscription|oauth\w+Resolvers)$/.test(exportName))
        continue;

      const open = match.index + match[0].length - 1;
      for (const [name, body] of topLevelEntries(source, open)) {
        fields.set(name, body);
      }
    }
  }

  return fields;
}

describe("root-field guard coverage", () => {
  const rootFieldNames = new Set(
    [
      schema.getQueryType(),
      schema.getMutationType(),
      schema.getSubscriptionType(),
    ]
      .filter((type) => type != null)
      .flatMap((type) => Object.keys(type!.getFields())),
  );

  const resolverFields = collectResolverFields();

  it("finds a source body for every root field in the schema", () => {
    // The anti-vacuous check: if the scraper stops matching (a module changes
    // how it exports resolvers), the sweep below would silently pass by
    // examining nothing. This fails first instead.
    const missing = [...rootFieldNames].filter(
      (name) => !resolverFields.has(name),
    );

    expect(missing).toEqual([]);
  });

  it("guards every root field that is not explicitly public", () => {
    const unguarded = [...rootFieldNames]
      .filter((name) => !(name in INTENTIONALLY_PUBLIC))
      .filter((name) => !(name in DELEGATES_TO))
      .filter((name) => {
        const body = resolverFields.get(name);
        return body != null && !GUARD_CALL.test(body);
      });

    expect(unguarded).toEqual([]);
  });

  it("keeps the exemption lists honest — every entry names a live field", () => {
    const stale = [
      ...Object.keys(INTENTIONALLY_PUBLIC),
      ...Object.keys(DELEGATES_TO),
    ].filter((name) => !rootFieldNames.has(name));

    expect(stale).toEqual([]);
  });
});
