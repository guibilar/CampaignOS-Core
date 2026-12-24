import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { Mutation } from "./resolvers/Mutation";

const schemaDir = join(dirname(fileURLToPath(import.meta.url)), "schema");

export const typeDefs = [
  readFileSync(join(schemaDir, "Mutation.graphql"), "utf-8"),
];

export const resolvers = {
  Mutation,
};
