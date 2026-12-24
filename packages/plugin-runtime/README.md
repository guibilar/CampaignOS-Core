# @campaignos/plugin-runtime

Discovers, validates, and registers plugins conforming to
`@campaignos/plugin-sdk`'s `Plugin` contract. Consumed by `apps/api` to
look up a plugin at runtime; feeds the compile-time compiler (KAN-55).

## Design decisions (KAN-54)

**Lives in `packages/plugin-runtime`, not `apps/api/src`.** Mirrors the
`packages/domain` / `packages/plugin-sdk` layering already in this repo:
framework-free, workspace-installable logic stays out of `apps/api` so it
stays independently testable and isn't accidentally coupled to Express/
GraphQL/Prisma. `apps/api` depends on this package the same way it depends
on `@campaignos/domain`.

**Registry pattern: in-memory `Map<string, Plugin>`, validated at
registration time.** `register()` runs `validatePlugin` (from
`plugin-sdk`) before inserting, and rejects a duplicate plugin id —
matching the "validated against `plugin-sdk` interfaces at registration
time" scoping note on the ticket.

**Static import list, dynamic loading out of scope.** Confirmed per the
ticket's own scope note: dynamic plugin loading depends on the compiler
(KAN-55), which doesn't exist yet. `KNOWN_PLUGINS` in `knownPlugins.ts` is
a plain array of statically-imported `Plugin` objects. Registering another
plugin is one import and one array entry there; no
other change to this package is needed.

**Cross-plugin `entityType` collision guard (KAN-193).** `validatePlugin`
(plugin-sdk) only dedupes `entityType` within one plugin's own
`entityExtensions` — nothing stopped a _different_ plugin from declaring
the same `entityType`, which would silently shadow the first one in every
`find()`-based lookup (`EntityService`, `apps/web`'s plugin-UI registry).
`register()` now checks a new plugin's `entityExtensions[].entityType`
against every already-registered plugin's and throws `ValidationError` on
a collision, naming both plugin ids. It fires for any plugin.

**Campaign's active-plugin selection is deliberately NOT built here.**
The ticket asks how a campaign records which plugin(s) are active (a
`Campaign` field vs. a join table). KAN-193 (Lanternfall's character sheet) — the
first real plugin to ship — activates its UI per-entity via
`entity.type` matching a registered `EntityExtension`, not a
campaign-level toggle, so this is still deferred, not needed for that
ticket's DoD either. `Campaign.disabledWindows`
(`packages/domain/src/campaign/Campaign.ts`) remains the precedent to
follow for that field whenever it is needed — a plain `string[]` on
`Campaign` with shape validation in the domain layer, and membership
validation against the registry's known ids left to the
application/service layer (mirroring `Entity.linkOwner`'s comment on
cross-aggregate checks living in the service, not the entity).

## Exports

- `createPluginRegistry(initialPlugins?)` — builds a registry, validating and indexing each initial plugin.
- `PluginRegistry` — `register`, `get`, `getOrThrow`, `has`, `list`.
- `KNOWN_PLUGINS` — the static list of built-in plugins (`@campaignos/lantern-plugin`'s `lanternPlugin`, so far).
- `createDefaultRegistry()` — `createPluginRegistry(KNOWN_PLUGINS)`, what `apps/api` should call.
