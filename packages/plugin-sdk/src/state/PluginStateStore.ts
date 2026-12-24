// The persistence PORT a plugin's server-side state handler writes through.
//
// This exists so a handler can live in the plugin package that owns the state
// it manages, rather than in apps/api. The older arrangement put Lanternfall's combat
// service/repository inside the core API on the reasoning that "a real handler
// needs DB access (Prisma), which would drag infrastructure concerns into this
// framework-free package" — but a handler needs *persistence*, not Prisma.
// This interface is that persistence, with no ORM, no model names, and no
// framework in it.
//
// It also can't be arranged the other way round: packages/plugin-runtime
// depends on the plugin packages (KNOWN_PLUGINS) and packages/database depends
// on plugin-runtime, so a plugin importing either would close a dependency
// cycle. The port has to live here, in the package everything already depends
// on inwards.
//
// `state` is an opaque JSON string on both sides. The host stores the exact
// bytes the plugin hands it and never parses them — only the plugin that wrote
// a slot, and its own client-side code, agree on the shape.
export interface PluginStateStore {
  load(campaignId: string, key: string): Promise<string | null>;
  save(campaignId: string, key: string, state: string): Promise<void>;
  clear(campaignId: string, key: string): Promise<void>;

  /**
   * Read-modify-write of one slot, serialized per slot by the host.
   *
   * `mutate` receives the slot's current state (null when unset) and returns
   * the state to write, or `undefined` to leave the slot untouched; throwing
   * aborts with nothing written. Resolves to the slot's state afterwards.
   *
   * A handler that loads, changes and saves through `load`/`save` loses
   * writes under concurrency: two requests read the same snapshot and the
   * later save silently discards the earlier one's change. Anything that
   * edits an existing slot rather than replacing it outright wants this.
   */
  modify(
    campaignId: string,
    key: string,
    mutate: (current: string | null) => string | undefined,
  ): Promise<string | null>;
}

// The host binds `pluginId` when it constructs a store, so a plugin can only
// ever reach its own slots — it never gets to name another plugin's namespace.
export type PluginStateStoreFactory = (pluginId: string) => PluginStateStore;
