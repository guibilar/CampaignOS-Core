import { EntityCategory, ValidationError } from "@campaignos/domain";

// The showcase-data contract a plugin optionally ships so `pnpm seed` can
// stand up a self-contained demo campaign for it (KAN: Lanternfall showcase seed).
// A plugin's seed is PURE DATA + a `run` callback that talks to the host
// through PluginSeedContext — it never imports the database package or a
// Prisma client itself, exactly the same one-directional coupling
// (plugin -> sdk, never plugin -> db) the rest of this package preserves.
// The seed RUNNER (packages/database/prisma/seed.ts) creates the campaign,
// a cast of demo users, and supplies the context; the plugin only decides
// WHAT to put in the campaign.

export type PluginSeedVisibility = "PUBLIC" | "STORYTELLER";

export interface PluginSeedEntityInput {
  // Free-text entity "type" (e.g. "town", "building") — the same
  // loosely-typed Entity.type the core uses. Used as the stored type ONLY
  // when `entityType` is absent; see there.
  type: string;
  category: EntityCategory;
  // Matches a registered EntityExtension.entityType (e.g. "Lantern Wayfarer",
  // "Lantern NPC") so `extensionValues` is validated against that plugin schema.
  // Omit for a plain core entity (Location/Organization/…) with no plugin
  // fields.
  //
  // When present this is what lands in Entity.type, overriding `type` — the
  // host has one type column and resolves both the character sheet and the
  // field schema by exact match on it, so a plugin entity whose stored type
  // is anything else silently has neither.
  entityType?: string;
  name: string;
  description?: string;
  visibility?: PluginSeedVisibility;
  isPlayerCharacter?: boolean;
  // Defaults to the core rule (CHARACTER shows on the graph, everything else
  // hidden) when omitted — see packages/domain's Entity.
  hiddenFromGraph?: boolean;
  icon?: string;
  color?: string;
  // A demo-user id (from PluginSeedContext.playerUserIds/storytellerUserId)
  // to own this entity as a player character.
  ownerUserId?: string;
  // Plugin-field values keyed by EntityFieldSchema.key, matching the
  // `entityType` extension's schema. Authored through the plugin's own
  // serializers so the shape is exactly what the app would persist.
  extensionValues?: Record<string, unknown>;
}

export interface PluginSeedRelationshipInput {
  sourceEntityId: string;
  targetEntityId: string;
  type: string;
  description?: string;
  visibility?: PluginSeedVisibility;
}

// The host-provided handle a plugin's seed drives. Every create returns the
// real generated id so the plugin can wire relationships and plugin-owned
// rows (e.g. a combat encounter's participant list) against actual ids.
export interface PluginSeedContext {
  campaignId: string;
  // Demo player-character owners, in a stable order; may be empty. A plugin
  // is free to ignore these and leave entities unowned.
  playerUserIds: string[];
  storytellerUserId: string;
  createEntity(input: PluginSeedEntityInput): Promise<string>;
  createRelationship(input: PluginSeedRelationshipInput): Promise<void>;
  // Writes one of this plugin's shared state slots (see PluginStateStore),
  // the same slots its own state handlers read at runtime. `key` matches a
  // declared PluginStateHandlerRegistration.key; `state` is JSON-serialized
  // by the runner and stored opaquely, exactly as the plugin's handler would
  // have written it.
  //
  // Replaced an escape hatch that named a Prisma model by string and wrote a
  // row into it. The runner needed no per-plugin knowledge either way, but
  // this one cannot reach a table the plugin doesn't own, and it cascades
  // with the campaign — so a seed no longer has to declare its tables for
  // purging.
  setPluginState(key: string, state: unknown): Promise<void>;
}

export interface PluginSeed {
  campaign: {
    // Must be unique across all seeded campaigns — the runner resets a prior
    // run by this name before re-seeding, same as the core seed.
    name: string;
    description?: string;
    combatMode?: "AUTOMATED" | "MANUAL";
  };
  run(ctx: PluginSeedContext): Promise<void>;
}

export function validatePluginSeed(seed: PluginSeed): void {
  if (!seed.campaign || typeof seed.campaign.name !== "string") {
    throw new ValidationError("Plugin seed must name its campaign.");
  }
  if (seed.campaign.name.trim() === "") {
    throw new ValidationError("Plugin seed campaign name must not be empty.");
  }
  if (typeof seed.run !== "function") {
    throw new ValidationError("Plugin seed must provide a run() function.");
  }
}
