import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { Mutation } from "./resolvers/Mutation";
import { Query } from "./resolvers/Query";
import { CampaignInvite } from "./resolvers/CampaignInvite";

const schemaDir = join(dirname(fileURLToPath(import.meta.url)), "schema");

function readTypeDefs(fileName: string): string {
  return readFileSync(join(schemaDir, fileName), "utf-8");
}

export const typeDefs = [
  readTypeDefs("CampaignInvite.graphql"),
  readTypeDefs("Mutation.graphql"),
  readTypeDefs("Query.graphql"),
];

export const resolvers = { Mutation, Query, CampaignInvite };
