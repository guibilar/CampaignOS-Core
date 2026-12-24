import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { Query } from "./resolvers/Query";

const schemaDir = join(dirname(fileURLToPath(import.meta.url)), "schema");

function readTypeDefs(fileName: string): string {
  return readFileSync(join(schemaDir, fileName), "utf-8");
}

export const typeDefs = [
  readTypeDefs("SystemSchema.graphql"),
  readTypeDefs("Query.graphql"),
];

// No type resolvers: SystemSchemaService already returns plain DTOs whose
// keys match the schema exactly, so the default field resolver is correct.
export const resolvers = { Query };
