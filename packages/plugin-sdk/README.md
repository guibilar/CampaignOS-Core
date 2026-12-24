# @campaignos/plugin-sdk

Contracts a CampaignOS plugin (Lanternfall is the example) implements. Consumed by the
plugin loader/registry (KAN-54) and the compile-time compiler (KAN-55).
Framework-free like `@campaignos/domain`: no Prisma, no GraphQL, no React
in the package root.

## Design decisions (KAN-53)

These were open questions on the ticket, resolved here so that plugins have a
fixed contract to build against.

**Distribution: in-repo workspace package, not npm.** A plugin is a
directory under `packages/<name>-plugin` (e.g. `packages/lantern-plugin`)
depending on `@campaignos/plugin-sdk` like any other workspace package.
KAN-54 already scopes its first version to "a static import list of known
plugins" — publishing to npm would solve a distribution problem nobody has
yet (there's exactly one consumer, this monorepo) and can be revisited if
a real out-of-tree plugin ever shows up.

**Entity extension: schema-driven fields validated against a plugin-owned
schema, not typed fields added to `Entity` itself.** `Entity.type` is
already a free string specifically so plugins don't need a core migration
per system (see `packages/domain/src/entity/Entity.ts`, and
`Relationship`'s "accepts an arbitrary plugin-defined type" test). One system
has a fixed set of fields and another lets the skill list vary per character,
so fixed fields on `Entity` would fit the first and break on the second. `EntityExtension` below declares a field schema
per entity type; a plugin stores the actual values whichever the
downstream KAN-54/loader decides (a JSON column keyed by plugin id is one
option), and validates them against this schema before write.

**Manifest is minimal:** `id`, `name`, `version`, `description`. No
declared-extension-points list on the manifest itself — `entityExtensions`
/ `relationshipTypes` / `eventTypes` being present on the `Plugin` object
already tells the loader what's declared, so a manifest-level duplicate
would just be a second source of truth to keep in sync.

**Extension points are added when a plugin needs one.** The first version had
entity fields, relationship types, and event types. Roll kinds, combat, shared
state, themes, timer sounds, and seeds came later, each with a real plugin to
test the shape against.

**UI is a separate optional subpath (`@campaignos/plugin-sdk/ui`), not
part of the core export.** Keeps the core package free of a React
dependency (per the "framework-free like `packages/domain`" requirement)
while still giving `apps/web` a typed shape to lazy-load a plugin's
bespoke components against, mirroring the RelGraph/Maps/Notes lazy-load
pattern (KAN-181).

## Exports

- `Plugin`, `PluginManifest` — top-level plugin shape a package default-exports.
- `EntityExtension`, `EntityFieldSchema`, `EntityFieldValue`, `validateEntityFieldValue` — entity field extension + validation.
- `validateImmutableFieldValues` / `validateStickyFieldValues` — the host-side checks behind `EntityFieldSchema.createOnly` (immutable once answered, for everyone) and `EntityFieldSchema.sticky` (once settled — `true`, or any non-null value — only a campaign writer may change it; the host applies it to the owning player's writes and to sheet change requests). See `docs/CREATING_A_PLUGIN.md` §3.
- `RollKindDefinition`, `rollKind`, `parseRollKindWriteMetadata`, `rollKindAcceptsWriteShape`, `matchesRollShape`, `rollKindShape` — a roll kind a plugin declares on `Plugin.rollKinds`: `parseMetadata`/`describe` (the read path), optional `redactMetadata`, and two optional write-time checks the host runs before persisting a roll — `parseWriteMetadata` (refuses a payload, e.g. a redacted one) and `validateWriteShape(metadata, { groups, modifier })` (refuses dice that are not the expression the payload describes). See `docs/CREATING_A_PLUGIN.md` §8.
- `RelationshipTypeDefinition` — a relationship type a plugin contributes.
- `EventTypeDefinition` — an event type a plugin contributes.
- `@campaignos/plugin-sdk/ui`: `PluginUISlot`, `PluginUIRegistration` — optional UI slot registration, no React types required.
- `@campaignos/plugin-sdk/ui`: `CharacterSheetSlotProps` — the concrete prop shape for a `PluginUISlot.CHARACTER_SHEET` registration (KAN-193), so a plugin's component and `apps/web`'s slot renderer agree on the contract without depending on each other.
- `PluginStateHandlerRegistration`, `PluginStateHandler`, `PluginStateHandlerDeps` — shared per-campaign state a plugin's own server-side code owns. `create(deps)` receives the plugin-scoped `PluginStateStore` plus two narrow read ports the host implements: `CampaignEntityDirectory` (`entityIdsIn`, `entityIdsOwnedBy`) and `CampaignDiceRollLog` (`findRoll` — one roll by id within a campaign, with the server's faces). `invoke` gets a `PluginStateActor` (`{ userId, isWriter }`); the registration's optional `memberMethods` are the only methods a non-writer member (a Player, never an Observer) may invoke, and the handler checks what that member may do within them.
