// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildASTSchema,
  getNamedType,
  parse,
  TypeInfo,
  visit,
  visitWithTypeInfo,
} from "graphql";
import type { DocumentNode } from "graphql";
import { describe, expect, it } from "vitest";

import {
  EditChatMessageDocument,
  RollDiceDocument,
  SendChatMessageDocument,
  UpdateEntityDocument,
} from "../gql/graphql";

// The API's own schema files — the same ones codegen reads.
const apiSrc = fileURLToPath(new URL("../../../api/src", import.meta.url));

function graphqlFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return graphqlFiles(path);
    }
    // Compared on forward slashes: `join` yields backslashes on Windows.
    return name.endsWith(".graphql") &&
      path.split(sep).join("/").includes("/graphql/schema/")
      ? [path]
      : [];
  });
}

const schema = buildASTSchema(
  parse(
    graphqlFiles(apiSrc)
      .map((path) => readFileSync(path, "utf8"))
      .join("\n"),
  ),
);

function selectedTypenames(document: DocumentNode): Set<string> {
  const typeInfo = new TypeInfo(schema);
  const names = new Set<string>();
  visit(
    document,
    visitWithTypeInfo(typeInfo, {
      Field() {
        const type = typeInfo.getType();
        if (type) {
          names.add(getNamedType(type).name);
        }
      },
    }),
  );
  return names;
}

// urql's document cache re-runs every active query holding any typename a
// mutation response contains. These three fire constantly (every roll, every
// line of chat, every sheet save and HP tick), so a nested member or user in
// their responses re-ran the campaign, its sessions, the chat page and the
// dice log on the actor's client each time.
describe("high-frequency mutation selections", () => {
  it.each([
    ["RollDice", RollDiceDocument],
    ["SendChatMessage", SendChatMessageDocument],
    ["UpdateEntity", UpdateEntityDocument],
  ])("%s returns no CampaignMember, User or Tag", (_name, document) => {
    const names = selectedTypenames(document as DocumentNode);
    expect(names.has("CampaignMember")).toBe(false);
    expect(names.has("User")).toBe(false);
    expect(names.has("Tag")).toBe(false);
  });

  it("sees a nested member when one is selected (the check itself works)", () => {
    // EditChatMessage deliberately keeps its author/recipients: an edit is
    // rare and its row must be complete.
    const names = selectedTypenames(EditChatMessageDocument as DocumentNode);
    expect(names.has("CampaignMember")).toBe(true);
    expect(names.has("User")).toBe(true);
  });
});
