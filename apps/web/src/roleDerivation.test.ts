import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// Same shape of backstop as pluginBoundary.test.ts, for audit finding D1:
// thirteen windows used to hand-roll the same writer check as a three-way OR
// over role literals, each copy free to drift from the others. Those all now
// come from isWritingRole/useCampaignRole/CampaignContext, and this walk
// keeps a fourteenth copy from growing back.
//
// The pattern is the OR chain specifically — a quoted writing role, `||`,
// and another quoted writing role in the same expression. A legitimate
// single-role check (`role === "OWNER"` for the Dashboard's manage button,
// MembersWindow's isOwner) doesn't match, and neither do the role ARRAYS in
// campaignRoles.ts/windowCatalog.ts, which have no `||` between entries.
const WRITER_CHECK =
  /"(?:OWNER|STORYTELLER|CO_STORYTELLER)"\s*\|\|[^;]*?"(?:OWNER|STORYTELLER|CO_STORYTELLER)"/;

const srcDir = dirname(fileURLToPath(import.meta.url));
const ALLOWED = new Set([
  // The two modules whose whole job is this derivation, plus the context
  // that serves it — and this file, whose fixtures below match on purpose.
  "hooks/useCampaignRole.ts",
  "lib/campaignRoles.ts",
  "lib/CampaignContext.tsx",
  "roleDerivation.test.ts",
]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe("apps/web role derivation boundary", () => {
  it("hand-rolls the three-role writer check nowhere outside the role modules", () => {
    const offenders = sourceFiles(srcDir)
      .filter((file) => WRITER_CHECK.test(readFileSync(file, "utf8")))
      .map((file) => relative(srcDir, file).split("\\").join("/"))
      .filter((file) => !ALLOWED.has(file));

    expect(offenders).toEqual([]);
  });

  it("still recognizes the shape it exists to catch", () => {
    // Guards the assertion above from passing vacuously if the regex is
    // edited into something that no longer matches the removed code.
    expect(
      WRITER_CHECK.test(
        'myRole === "OWNER" ||\n    myRole === "STORYTELLER" ||\n    myRole === "CO_STORYTELLER"',
      ),
    ).toBe(true);
    expect(
      WRITER_CHECK.test(
        'role === "OWNER" || role === "STORYTELLER" || role === "CO_STORYTELLER"',
      ),
    ).toBe(true);
    // ...without flagging the legitimate shapes it must ignore.
    expect(WRITER_CHECK.test('role === "OWNER"')).toBe(false);
    expect(
      WRITER_CHECK.test('["OWNER", "STORYTELLER", "CO_STORYTELLER"]'),
    ).toBe(false);
  });
});
