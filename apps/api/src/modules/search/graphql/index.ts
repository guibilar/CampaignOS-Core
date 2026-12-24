import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { Query } from "./resolvers/Query";
import { SearchHit } from "./resolvers/SearchHit";

const schemaDir = join(dirname(fileURLToPath(import.meta.url)), "schema");

function readTypeDefs(fileName: string): string {
  return readFileSync(join(schemaDir, fileName), "utf-8");
}

export const typeDefs = [
  readTypeDefs("Search.graphql"),
  readTypeDefs("Query.graphql"),
];

export const resolvers = { Query, SearchHit };
