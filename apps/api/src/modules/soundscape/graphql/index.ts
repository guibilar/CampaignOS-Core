import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { Query } from "./resolvers/Query";
import { Mutation } from "./resolvers/Mutation";
import { AudioTrack } from "./resolvers/AudioTrack";
import { Subscription } from "./resolvers/Subscription";
import { Soundscape, SoundscapeChannel } from "./resolvers/Soundscape";

const schemaDir = join(dirname(fileURLToPath(import.meta.url)), "schema");

function readTypeDefs(fileName: string): string {
  return readFileSync(join(schemaDir, fileName), "utf-8");
}

export const typeDefs = [
  readTypeDefs("AudioTrack.graphql"),
  readTypeDefs("SoundscapeChannel.graphql"),
  readTypeDefs("Query.graphql"),
  readTypeDefs("Mutation.graphql"),
  readTypeDefs("Subscription.graphql"),
];

export const resolvers = {
  Query,
  Mutation,
  Subscription,
  AudioTrack,
  Soundscape,
  SoundscapeChannel,
};
