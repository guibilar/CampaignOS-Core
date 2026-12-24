// PluginStateHandler and its persistence port moved to
// @campaignos/plugin-sdk (state/), so a plugin package can implement a
// handler for its own state without depending on this package — this one
// imports the plugin packages themselves via knownPlugins.ts, so the reverse
// edge would be a cycle.
//
// Re-exported here so apps/api's existing `@campaignos/plugin-runtime`
// imports keep resolving.
export type {
  PluginStateHandler,
  PluginStateHandlerRegistration,
  PluginStateStore,
  PluginStateStoreFactory,
} from "@campaignos/plugin-sdk";
