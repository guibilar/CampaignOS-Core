import { createPluginRegistry, PluginRegistry } from "./PluginRegistry";
import { KNOWN_PLUGINS } from "./knownPlugins";

export * from "./PluginRegistry";
export * from "./knownPlugins";
export type {
  PluginStateHandler,
  PluginStateHandlerRegistration,
  PluginStateStore,
  PluginStateStoreFactory,
} from "./PluginStateHandler";
export * from "./PluginStateHandlerRegistry";
export * from "./combatRegistry";
export * from "./entityExtensionRegistry";
export * from "./rollKindRegistry";
export * from "./themeRegistry";
export * from "./timerSoundRegistry";

export function createDefaultRegistry(): PluginRegistry {
  return createPluginRegistry(KNOWN_PLUGINS);
}
