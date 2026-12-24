import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Mutation } from "./resolvers/Mutation";
import { Query } from "./resolvers/Query";

const schemaDir = join(dirname(fileURLToPath(import.meta.url)), "schema");

function readTypeDefs(fileName: string): string {
  return readFileSync(join(schemaDir, fileName), "utf-8");
}

export const typeDefs = [readTypeDefs("OAuth.graphql")];

export const resolvers = {
  Query,
  Mutation,
};
