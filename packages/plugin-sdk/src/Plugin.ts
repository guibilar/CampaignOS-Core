import { ValidationError } from "@campaignos/domain";
import { RollKindDefinition, validateRollKindDefinition } from "./dice";
import { EntityExtension, validateEntityExtension } from "./entity";
import { PluginManifest, validatePluginManifest } from "./manifest";
import {
  RelationshipTypeDefinition,
  validateRelationshipTypeDefinition,
} from "./relationship";
import { EventTypeDefinition, validateEventTypeDefinition } from "./event";
import { PluginTheme, validatePluginTheme } from "./theme";
import {
  PluginTimerSoundPack,
  validatePluginTimerSoundPack,
} from "./timer-sound";
import {
  PluginStateHandlerRegistration,
  validatePluginStateHandlerRegistration,
} from "./state";
import { CombatExtension, validateCombatExtension } from "./combat";
import { PluginSeed, validatePluginSeed } from "./seed";

// The contract a plugin package (e.g. packages/lantern-plugin) default-exports.
// The loader (KAN-54) registers against this shape; the compiler (KAN-55)
// reads it to generate whatever it decides to generate.
export interface Plugin {
  manifest: PluginManifest;
  entityExtensions?: EntityExtension[];
  // The kinds of roll this system makes, and how to read each one back —
  // see dice/RollKind.ts. A plugin that rolls dice at all should declare
  // them: without a kind a roll is persisted as bare dice plus an optional
  // human note, and every surface can only show it as such.
  rollKinds?: RollKindDefinition[];
  relationshipTypes?: RelationshipTypeDefinition[];
  eventTypes?: EventTypeDefinition[];
  // Plain metadata only — a theme's lazily-loaded stylesheet/fonts/icons
  // live in the plugin's separate ./theme-assets export, never here (see
  // PluginTheme.ts). Keeps `Plugin` safe to import eagerly server-side.
  themes?: PluginTheme[];
  // Plain metadata only, like themes — but with no lazy assets counterpart
  // at all: the WAVs are served by apps/web from a path derived from the
  // key (see PluginTimerSoundPack.ts).
  timerSoundPacks?: PluginTimerSoundPack[];
  // Server-side handlers for this plugin's shared per-campaign state slots.
  // The host calls each `create` with a PluginStateStore scoped to this
  // plugin's id, then dispatches the generic mutatePluginState/pluginState
  // GraphQL surface into the resulting handler. Declared here (rather than
  // registered by the host) so a plugin owns the code that reads and writes
  // its own state — see state/PluginStateStore.ts for why the persistence
  // arrives as a port instead of the plugin reaching for a database.
  stateHandlers?: PluginStateHandlerRegistration[];
  // Declares that this system has combat, and how a fight starts. Absent for
  // a system with no combat at all — the host then has no Combat window to
  // offer. See combat/CombatExtension.ts.
  combat?: CombatExtension;
  // Optional showcase data `pnpm seed` materializes into a self-contained
  // demo campaign for this plugin — pure data + a host-driven callback, no
  // database dependency (see seed.ts).
  seed?: PluginSeed;
}

export function validatePlugin(plugin: Plugin): void {
  validatePluginManifest(plugin.manifest);

  const entityTypes = new Set<string>();
  for (const extension of plugin.entityExtensions ?? []) {
    validateEntityExtension(extension);
    if (entityTypes.has(extension.entityType)) {
      throw new ValidationError(
        `Plugin '${plugin.manifest.id}' declares entity extension '${extension.entityType}' more than once.`,
      );
    }
    entityTypes.add(extension.entityType);
  }

  const rollKinds = new Set<string>();
  for (const definition of plugin.rollKinds ?? []) {
    validateRollKindDefinition(definition);
    if (rollKinds.has(definition.kind)) {
      throw new ValidationError(
        `Plugin '${plugin.manifest.id}' declares roll kind '${definition.kind}' more than once.`,
      );
    }
    rollKinds.add(definition.kind);
  }

  const relationshipTypes = new Set<string>();
  for (const definition of plugin.relationshipTypes ?? []) {
    validateRelationshipTypeDefinition(definition);
    if (relationshipTypes.has(definition.type)) {
      throw new ValidationError(
        `Plugin '${plugin.manifest.id}' declares relationship type '${definition.type}' more than once.`,
      );
    }
    relationshipTypes.add(definition.type);
  }

  const eventTypes = new Set<string>();
  for (const definition of plugin.eventTypes ?? []) {
    validateEventTypeDefinition(definition);
    if (eventTypes.has(definition.type)) {
      throw new ValidationError(
        `Plugin '${plugin.manifest.id}' declares event type '${definition.type}' more than once.`,
      );
    }
    eventTypes.add(definition.type);
  }

  const themeKeys = new Set<string>();
  for (const theme of plugin.themes ?? []) {
    validatePluginTheme(theme);
    if (themeKeys.has(theme.key)) {
      throw new ValidationError(
        `Plugin '${plugin.manifest.id}' declares theme '${theme.key}' more than once.`,
      );
    }
    themeKeys.add(theme.key);
  }

  const timerSoundKeys = new Set<string>();
  for (const pack of plugin.timerSoundPacks ?? []) {
    validatePluginTimerSoundPack(pack);
    if (timerSoundKeys.has(pack.key)) {
      throw new ValidationError(
        `Plugin '${plugin.manifest.id}' declares timer sound pack '${pack.key}' more than once.`,
      );
    }
    timerSoundKeys.add(pack.key);
  }

  const stateKeys = new Set<string>();
  for (const registration of plugin.stateHandlers ?? []) {
    validatePluginStateHandlerRegistration(registration);
    if (stateKeys.has(registration.key)) {
      throw new ValidationError(
        `Plugin '${plugin.manifest.id}' declares state handler '${registration.key}' more than once.`,
      );
    }
    stateKeys.add(registration.key);
  }

  if (plugin.combat) {
    validateCombatExtension(plugin.combat);
    // The window reads the encounter from `combat.stateKey` while the server
    // serves it from a stateHandlers entry — if those disagree, the Combat
    // window silently talks to a slot nothing is registered for. Catch it at
    // registration instead of at play time.
    if (!stateKeys.has(plugin.combat.stateKey)) {
      throw new ValidationError(
        `Plugin '${plugin.manifest.id}' declares combat state key '${plugin.combat.stateKey}' with no matching state handler.`,
      );
    }
  }

  if (plugin.seed) {
    validatePluginSeed(plugin.seed);
  }
}
