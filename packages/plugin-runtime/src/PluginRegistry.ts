import { NotFoundError, ValidationError } from "@campaignos/domain";
import { Plugin, validatePlugin } from "@campaignos/plugin-sdk";

export interface PluginRegistry {
  register(plugin: Plugin): void;
  get(id: string): Plugin | undefined;
  getOrThrow(id: string): Plugin;
  has(id: string): boolean;
  list(): Plugin[];
}

export function createPluginRegistry(
  initialPlugins: Plugin[] = [],
): PluginRegistry {
  const plugins = new Map<string, Plugin>();

  function register(plugin: Plugin): void {
    validatePlugin(plugin);

    const id = plugin.manifest.id;
    if (plugins.has(id)) {
      throw new ValidationError(`Plugin '${id}' is already registered.`);
    }

    // validatePlugin only dedupes entityType within this one plugin's own
    // entityExtensions — nothing stops a *different* plugin from declaring
    // the same entityType, which would silently shadow the first in every
    // find()-based lookup (EntityService, apps/web's plugin-UI registry).
    // Only surfaces once a second plugin exists, but cheap to catch here
    // rather than leaving it a silent correctness bug.
    for (const extension of plugin.entityExtensions ?? []) {
      for (const registered of plugins.values()) {
        const collision = registered.entityExtensions?.find(
          (existing) => existing.entityType === extension.entityType,
        );
        if (collision) {
          throw new ValidationError(
            `Plugin '${id}' declares entity extension '${extension.entityType}', ` +
              `already registered by plugin '${registered.manifest.id}'.`,
          );
        }
      }
    }

    // Same reasoning as the entityType guard above: validatePlugin only
    // dedupes theme keys within this one plugin's own `themes` array.
    for (const theme of plugin.themes ?? []) {
      for (const registered of plugins.values()) {
        const collision = registered.themes?.find(
          (existing) => existing.key === theme.key,
        );
        if (collision) {
          throw new ValidationError(
            `Plugin '${id}' declares theme '${theme.key}', ` +
              `already registered by plugin '${registered.manifest.id}'.`,
          );
        }
      }
    }

    // And again for timer sound packs: two plugins sharing a pack key would
    // collapse into one entry in the web client's cue table, last one wins.
    for (const pack of plugin.timerSoundPacks ?? []) {
      for (const registered of plugins.values()) {
        const collision = registered.timerSoundPacks?.find(
          (existing) => existing.key === pack.key,
        );
        if (collision) {
          throw new ValidationError(
            `Plugin '${id}' declares timer sound pack '${pack.key}', ` +
              `already registered by plugin '${registered.manifest.id}'.`,
          );
        }
      }
    }

    plugins.set(id, plugin);
  }

  function get(id: string): Plugin | undefined {
    return plugins.get(id);
  }

  function getOrThrow(id: string): Plugin {
    const plugin = plugins.get(id);
    if (!plugin) {
      throw new NotFoundError(`Plugin '${id}' is not registered.`);
    }
    return plugin;
  }

  function has(id: string): boolean {
    return plugins.has(id);
  }

  function list(): Plugin[] {
    return [...plugins.values()];
  }

  const registry: PluginRegistry = { register, get, getOrThrow, has, list };

  for (const plugin of initialPlugins) {
    registry.register(plugin);
  }

  return registry;
}
