import { ValidationError } from "@campaignos/domain";
import type {
  CampaignDiceRollLog,
  CampaignEntityDirectory,
  CampaignEntitySheetsFactory,
  Plugin,
  PluginStateHandler,
  PluginStateStoreFactory,
} from "@campaignos/plugin-sdk";

export interface PluginStateHandlerRegistry {
  register(
    pluginId: string,
    key: string,
    handler: PluginStateHandler,
    memberMethods?: readonly string[],
  ): void;
  find(pluginId: string, key: string): PluginStateHandler | undefined;
  /**
   * Whether a member who is not a writer may invoke `method` on this slot —
   * only when the plugin's registration listed it in `memberMethods`. False
   * for an unregistered slot, so the host's gate fails closed.
   */
  isMemberMethod(pluginId: string, key: string, method: string): boolean;
}

function scopeKey(pluginId: string, key: string): string {
  return `${pluginId}:${key}`;
}

export function createPluginStateHandlerRegistry(): PluginStateHandlerRegistry {
  const handlers = new Map<string, PluginStateHandler>();
  const memberMethodsByScope = new Map<string, ReadonlySet<string>>();

  // `key` is passed alongside the handler rather than read off it: it belongs
  // to the plugin's declaration (PluginStateHandlerRegistration), which is
  // what makes it validatable before anything is constructed.
  function register(
    pluginId: string,
    key: string,
    handler: PluginStateHandler,
    memberMethods: readonly string[] = [],
  ): void {
    const scoped = scopeKey(pluginId, key);
    if (handlers.has(scoped)) {
      throw new ValidationError(
        `A state handler for plugin '${pluginId}' key '${key}' is already registered.`,
      );
    }
    handlers.set(scoped, handler);
    memberMethodsByScope.set(scoped, new Set(memberMethods));
  }

  function find(pluginId: string, key: string): PluginStateHandler | undefined {
    return handlers.get(scopeKey(pluginId, key));
  }

  function isMemberMethod(
    pluginId: string,
    key: string,
    method: string,
  ): boolean {
    return (
      memberMethodsByScope.get(scopeKey(pluginId, key))?.has(method) ?? false
    );
  }

  return { register, find, isMemberMethod };
}

/**
 * Builds the host's handler registry from what the plugins themselves declare
 * (`Plugin.stateHandlers`), handing each one a store already scoped to its own
 * plugin id.
 *
 * This is the whole of the host's per-plugin server wiring: adding a plugin
 * with shared campaign state requires no change here and none in apps/api —
 * only the plugin's own declaration.
 */
export function registerPluginStateHandlers(
  plugins: readonly Plugin[],
  storeFor: PluginStateStoreFactory,
  entities: CampaignEntityDirectory,
  diceRolls: CampaignDiceRollLog,
  sheetsFor: CampaignEntitySheetsFactory,
  registry: PluginStateHandlerRegistry = createPluginStateHandlerRegistry(),
): PluginStateHandlerRegistry {
  for (const plugin of plugins) {
    const pluginId = plugin.manifest.id;
    const registrations = plugin.stateHandlers ?? [];
    if (registrations.length === 0) continue;
    // The sheet port is per-plugin like the store: scoped to the entity types
    // this plugin itself declares, so it reads only sheet data its own schema
    // defines.
    const sheets = sheetsFor(
      (plugin.entityExtensions ?? []).map((extension) => extension.entityType),
    );
    for (const registration of registrations) {
      registry.register(
        pluginId,
        registration.key,
        // The store is per-plugin, so a handler can only reach its own
        // slots. The directory is not: it answers about the host's own
        // entities, and a plugin only ever gets to ask which ids belong to
        // a campaign it was already authorized for. The dice-roll log is
        // likewise host-wide and read-only: one roll by id, or one roller's
        // own rolls of one kind for one character.
        registration.create({
          store: storeFor(pluginId),
          entities,
          diceRolls,
          sheets,
        }),
        // Declared on the registration, so the host's write gate reads it
        // without asking the handler — see isMemberMethod.
        registration.memberMethods,
      );
    }
  }
  return registry;
}
