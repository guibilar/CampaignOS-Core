# Creating a Plugin

> Practical, ordered how-to for an agent implementing a new RPG-system plugin
> . Companion to `AGENTS.md`, not a
> replacement for it — `AGENTS.md`'s "packages/plugin-sdk", "packages/plugin-
> runtime", and "packages/lantern-plugin" sections are the reference for what's
> already built and why each contract looks the way it does; this file is the
> checklist for building the next one.
>
> `packages/lantern-plugin` is the one plugin built end to end against every
> contract below. When a step here is underspecified, read the matching file
> in `lantern-plugin` — it is the working precedent, not just a target design.

---

## 0. Scope check first

A plugin represents **one RPG system** (Lanternfall is the example) and nothing else. It cannot modify core features,
replace pages, alter navigation, or inject arbitrary components — it can only
fill the extension points `@campaignos/plugin-sdk` declares. If a task looks
like it needs core (`apps/api`, `apps/web`, `packages/domain`) to change
_because_ of a plugin's needs, that is a new extension point to add to
`plugin-sdk`, not a reason to reach into core from the plugin.

There is no plugin compiler yet (`packages/compiler` is empty — see
"Compiler Workflow" in `AGENTS.md`, which describes the target design, not
current behavior). Plugins register through a **static, hand-maintained
list** (`plugin-runtime`'s `KNOWN_PLUGINS`). Don't build dynamic/runtime
plugin discovery to work around that — it's an explicit non-goal until the
compiler exists.

---

## 1. Scaffold the package

Create `packages/<name>-plugin` (kebab-case, **must end in `-plugin`** —
`packages/database/scripts/syncPluginSchemas.ts` discovers plugin Prisma
schemas by that directory-name suffix, and the npm package name must match
it too, since `eslint.pluginBoundary.js` bans importing anything matching
`@campaignos/*-plugin` from core).

Copy the shape of `packages/lantern-plugin`:

- **`package.json`** — name `@campaignos/<name>-plugin`, `private: true`,
  `type: "module"`, `main`/`types` pointing at `dist/`. `exports` map has the
  root entry plus, only if you build them (see steps 8–9), `./ui`,
  `./theme-assets` and `./timer-sound-assets` subpaths — each points at
  TS/TSX _source_ directly
  (`default`/`types`), not `dist`, since those subpaths are excluded from the
  main `tsc` build (see below) and consumed straight from source by
  `apps/web`'s Vite build. Scripts: `build` (`tsc -p tsconfig.json`), `clean`,
  `lint`, `test`/`test:unit` (Vitest), plus a `typecheck:<subpath>` script
  (`tsc --noEmit -p tsconfig.<subpath>.json`) for each subpath that exists. Dependencies:
  `@campaignos/domain`, `@campaignos/plugin-sdk`, `@campaignos/ui` (only if
  you build UI), `react` as a peer dependency (only if you build UI).
- **`tsconfig.json`** — extends `../../tsconfig.base.json`, `rootDir: "src"`,
  `outDir: "dist"`, and **excludes** `src/**/*.test.ts(x)` plus
  `src/**/ui` and `src/**/assets`. This is what keeps the eagerly-imported root
  package (the one `plugin-runtime`/`apps/api` load server-side) free of JSX,
  CSS and binary assets. Note the glob rather than a list of paths: see
  "Lay `src/` out by subsystem" below for why that matters.
- **`tsconfig.ui.json`** / **`tsconfig.theme-assets.json`** /
  **`tsconfig.timer-sound-assets.json`** — separate `noEmit` configs (only
  needed for the subpaths you build) with DOM libs (and `jsx: "react-jsx"`
  where there is JSX). `tsconfig.ui.json` includes `src/**/ui`; the asset ones
  include their own `assets` directory. These are type-checked but never
  compiled to `dist` — `apps/web`'s bundler consumes the source directly.
- **`eslint.config.js`** — mirror `lantern-plugin`'s: `js.configs.recommended` +
  `tseslint.configs.recommended` + `reactHooks.configs.flat.recommended` over
  `**/*.{ts,tsx}`.
- **Vitest config** — a `vitest.config.ts` at minimum. If you ship theme
  stylesheets imported with `?raw` (step 7), scope `css` to
  `{ include: [/\?raw$/] }` rather than `css: true` — transforming every
  `.module.css` import package-wide slows down every component test.

No `pnpm-workspace.yaml` edit is needed — `packages/*` is already globbed.
Just add `package.json` and run `pnpm install` so the lockfile picks up the
new workspace package.

### Lay `src/` out by subsystem

Only three files belong at the root of `src/`: `manifest.ts`, `plugin.ts` and
`index.ts`. Everything else goes in a folder named after a subsystem of the
game — the thing someone would look up in the rulebook — and **that folder owns
its data, its rules and its UI together**. `lantern-plugin` reads:

```
src/
    manifest.ts / plugin.ts / index.ts
    sheets/  dice/  combat/
    campaign/       relationship types and the seed
    presentation/   themes/ and timerSounds/, each an eager metadata
                    index.ts plus a lazy browser payload under assets/
    ui/             ONLY what genuinely spans subsystems, plus index.tsx
                    (the UI-slot registry behind the ./ui subpath)
```

Two rules make this work rather than just look tidy:

1. **Browser-only code always lives under a `ui/` or an `assets/` directory.**
   That is precisely what `tsconfig.json` excludes, so the boundary between
   "safe for `apps/api`" and "needs a bundler" is visible in the tree instead
   of maintained in a config list. Add a component to
   `src/<subsystem>/ui/` and it is already on the right side of the line.
2. **A subsystem folder is not a barrel.** Import the module you mean
   (`../sheets/attributes`), not a folder index.

Resist filing by technical layer (`calculations/`, `ui/`, `types/`): one rule
of the game then ends up in three folders, none of them named after it.

---

## 2. Write the manifest

`src/manifest.ts`:

```ts
import { PluginManifest } from "@campaignos/plugin-sdk";

export const lanternManifest: PluginManifest = {
  id: "lanternfall", // lowercase kebab-case — validatePluginManifest enforces this
  name: "Lanternfall",
  version: "1.0.0",
  description: "Travellers who keep the road lamps lit.",
};
```

`id` must match `/^[a-z][a-z0-9-]*$/`, `version` must be plain semver
(`\d+\.\d+\.\d+`). This `id` is the value every other cross-referencing table
uses: `apps/web`'s `KNOWN_PLUGIN_MODULES` key, `PluginState.pluginId`, theme
`[data-preset]` values live under the plugin's own `theme.key`, not this id.

---

## 3. Declare entity extensions

One `EntityExtension` per `Entity.type` your system needs (e.g.
`"Lantern Wayfarer"`), each with a `category` (`@campaignos/domain`'s
`EntityCategory`) and a flat `fields: EntityFieldSchema[]`:

```ts
export interface EntityFieldSchema {
  key: string;
  label: string;
  type: "string" | "text" | "number" | "boolean" | "enum";
  required?: boolean;
  options?: string[]; // required, non-empty when type is "enum"
  min?: number;
  max?: number; // "number" only
  maxLength?: number; // "string"/"text" only
  createOnly?: boolean; // answered at creation, immutable afterwards
  sticky?: boolean; // once settled, only a campaign writer may change it
}
```

Two flags lock a value, for different reasons:

- `createOnly` — the answer classifies what the entity _is_ (a person
  or a beast, say). Offered on the New Entity form, and nobody,
  writers included, may change it once set (`validateImmutableFieldValues`).
- `sticky` — a one-way progress marker on a sheet a player may edit ("this
  step is done"). Once settled — `true` for a boolean, any non-null value
  otherwise — a write made on a non-writer's behalf (the owning player's
  own save, or a sheet change request they submit, checked again when it is
  approved) may not change it, `null` included (`validateStickyFieldValues`).
  A campaign writer's write is not checked, so the Storyteller can reset it
  to let the player redo the step.

`Entity.type` itself stays a free string in core on purpose (see
`packages/plugin-sdk/README.md`'s "Design decisions") — this schema is what
validates the values a client writes into `Entity.extensionValues` (a flat
JSON scalar map, wholesale-replace semantics).

**Variable-length data (skills, inventory, spells, ...) is ONE JSON-encoded
field holding an array/object, not one `EntityFieldSchema` per item.**
Lanternfall has no such mechanic, so it has no example of this.

Extensions are **not character-only**: `category` is the full `EntityCategory`
(`CHARACTER | LOCATION | ORGANIZATION | ITEM | OTHER`), and nothing in the SDK,
`EntityService` or `SystemSchemaService` treats `CHARACTER` specially. Lanternfall's
`relicExtension` (`category: EntityCategory.ITEM`) is the reference for a
non-character sheet. Two things are worth knowing:

- **Reuse a key across extensions deliberately.** A type change keeps the keys
  that both types declare and drops the rest. The Wayfarer and NPC sheets share
  their attribute and vigor keys, so those values survive a retype.
- **Sections and ordering are UI, not schema.** `EntityFieldSchema` has no
  group/order/unit metadata; the sheet component decides layout.

`validatePlugin` rejects two `EntityExtension`s with the same `entityType`
inside your own plugin; `PluginRegistry.register` additionally rejects a
second _different_ plugin declaring an already-registered `entityType`.

Prefix every `entityType` with your system's short name ("Lantern
NPC"). `Entity.type` is one free string shared by core and every
system, and the host refuses a type that belongs to a different campaign
system — so a bare "NPC" or "Wayfarer" would stop every other campaign
from using that word for its own entities.

---

## 4. Optional: relationship types and event types

`relationshipTypes?: RelationshipTypeDefinition[]` — `{ type, label,
description?, inverseOf? }`. Feeds a type-suggestion list only;
`Relationship.type` in core stays a free string and nothing is enforced.

`eventTypes?: EventTypeDefinition[]` — `{ type, label, description? }`.
Vocabulary only — core's `Event` has no `type` field yet, this just
pre-declares what a future one would draw from.

Skip both if your system has nothing to add here yet; they're the easiest
extension points to grow later without breaking anything.

---

## 5. Optional: shared server-side state

Only needed for state shared across a whole campaign/session that isn't
"a value on one entity" — Lanternfall's combat encounter is the model case.
Per-entity data belongs in `extensionValues` (step 3), not here.

```ts
stateHandlers: [
  {
    key: "combatEncounter",
    create: ({ store, entities, diceRolls, sheets }: PluginStateHandlerDeps) =>
      handler,
    memberMethods: ["answerReaction"], // optional; Lanternfall has none
  },
],
```

- `key` is alphanumeric camelCase, namespacing this plugin's state "slots".
- `create(deps)` returns a `PluginStateHandler` — `load(campaignId)`,
  `invoke(campaignId, method, argsJson, actor)` and `redactForViewer` —
  where `method`/`argsJson` are your own vocabulary; the host (`apps/api`)
  forwards them verbatim without parsing.
- Writing a slot is writer-only (Owner/Storyteller/Co-Storyteller) unless
  the method is in `memberMethods`: those a Player may call too (never an
  Observer, never in a scenario workspace). The host enforces the list;
  **what the member may do inside the method is yours to check**, from the
  `actor` (`{ userId, isWriter }`) — e.g. only for a character they own
  (`deps.entities.entityIdsOwnedBy`). Never take a member's claimed outcome
  on trust: have them roll through `onRollDice`, send the roll's id
  (`RollDiceResult.id`), and re-read it with `deps.diceRolls.findRoll` —
  the roller, entity, kind, metadata, faces and `createdAt` are the
  server's. Two more checks close the gaps a roll id alone leaves open:
  `deps.diceRolls.rollsSince` (that roller's rolls of that kind for that
  entity since an instant, earliest first) lets you insist the roll is their
  FIRST attempt, so nobody rerolls until it succeeds; and the metadata's
  skill value is the roller's own claim, so compare it with
  `deps.sheets.sheetValues(campaignId, entityId)` — the entity's scalar
  `extensionValues`, readable only for your plugin's own declared entity
  types. Keep the list short: every name on it is a write
  any player can make.
- `store: PluginStateStore` (`load`/`save`/`clear`, plus a serialized read-modify-write `modify` for editing an existing slot without losing a concurrent write; opaque JSON string) is the
  **only** persistence your handler touches. Never import
  `@campaignos/database` or a Prisma client from a plugin — `plugin-runtime`
  imports plugin packages and `packages/database` imports `plugin-runtime`,
  so a plugin importing either closes a dependency cycle. This is why the
  persistence _port_ lives in `plugin-sdk` instead.
- The host binds `pluginId` when constructing the store, so your handler can
  only ever reach its own slots.

If you genuinely need a queryable relational table (rare — `PluginState`'s
opaque JSON slot covers most shared state), your package can own a `prisma/`
directory with its own `.prisma` model file.
`packages/database/scripts/syncPluginSchemas.ts` auto-discovers any
`packages/*-plugin/prisma` directory at build time and copies it into
Prisma's schema-folder search path — no edit needed there, purely by the
`-plugin` directory-name convention from step 1.

A plugin package can also own a genuine DDD-shaped domain aggregate under its
own `src/<subsystem>/domain/` (not `packages/domain` — that stays core-only).
Lanternfall needs less: `combat/encounter.ts` is pure functions over the JSON
that the `PluginState` slot stores.

---

## 6. Optional: combat

Only if your system has combat — its absence means the host offers no Combat
window for campaigns using this plugin.

```ts
combat: {
  stateKey: "combatEncounter", // must equal a key from stateHandlers above
  async computeTurnOrder({ combatants, rollDice }) {
    // return combatant entity ids in turn order
  },
},
```

`stateKey` must match one of your own `stateHandlers[].key` —
`validatePlugin` throws at registration time if it doesn't, rather than
letting the Combat window silently talk to a slot nothing serves. Declare the
state handler (step 5) before wiring combat.

If your system rolls for initiative, roll through the supplied
`rollDice(entityId, input)` per combatant — never `Math.random()`. Every die
roll must land in the campaign's shared, real-time dice log the same way an
ordinary skill check does.

`CombatExtension` only decides _where_ the encounter's state lives and what
order combatants act in. All the system-specific combat UI, actions, and
damage math belongs on your `COMBATANT_CARD` UI slot component (step 9), not
here — the host's Combat window shell (roster, round counter, turn pointer)
stays entity-type-agnostic.

---

## 7. Optional: theming

`themes?: PluginTheme[]` on the root `Plugin` object — plain, eager metadata:

```ts
{ key: "lantern-dusk", label: "Dusk", swatch: "#B8902E",
  supportsColorScheme: ["light", "dark"] }
```

`key` is lowercase kebab-case (becomes a `[data-preset]` value); safe to sit
on the eagerly-imported `Plugin` object, including server-side, since it
carries no assets.

The **heavy** half — the actual stylesheet and any icon overrides — goes in
a **separate** `./theme-assets` subpath export
(`PluginThemeAssets[]`: `{ key, stylesheet: () => Promise<...>, icons?:
[...] }`, lazily `import()`-ed), matching each `key` back to a declared
`PluginTheme`. Never put stylesheets/icon components on the root `Plugin`
object — that would drag CSS/React into `apps/api`'s dependency graph, which
only ever imports the root export.

### Timer sounds

A system can also contribute a **timer sound pack** — the four cues the
countdown widget plays (`start`, `pause`, `reset`, `complete`). It splits the
same way theming does, for the same reason.

The eager half is `timerSoundPacks?: PluginTimerSoundPack[]` on the root
`Plugin` object — `{ key, label, description }`, where `key` is lowercase
kebab-case and becomes `CampaignTheme.timerSoundKey` once an owner picks it.

The audio half is a `./timer-sound-assets` subpath exporting
`PluginTimerSoundAssets[]`:

```ts
import completeUrl from "./lantern-bell/timer-complete.wav?url";
// ...

export const LANTERN_TIMER_SOUND_ASSETS: PluginTimerSoundAssets[] = [
  { key: "lantern-bell", cues: { start, pause, reset, complete } },
];
```

Note these are URL strings, not the lazy loaders `PluginThemeAssets` uses:
the host's play path has to stay synchronous, because the browser autoplay
unlock binds to one `HTMLAudioElement`. The bytes are still only fetched when
a cue first plays. The `?url` import is what keeps the files inside your
package — put them in `src/presentation/timerSounds/assets/<key>/` and declare
`*.wav?url` in a `.d.ts` there, next to the module.

Cover all four cues: there is no per-cue fallback to another pack, and
`validatePluginTimerSoundAssets` will tell you so.

If you generate your sounds rather than checking in hand-made ones, the
synthesis toolkit at the repo root (`scripts/wavSynth.mjs` — voices, mixing,
a WAV writer, no style keys) is shared; give your package its own
`scripts/generateTimerSounds.mjs` holding only your recipe, as
`lantern-plugin` does.

---

## 8. Optional: roll kinds

If your system rolls dice, declare what each roll MEANS. A roll persists as
bare dice plus an optional human note; a roll _kind_ is what lets every
surface say "Wits — 14 against 12 — Success" instead of "2d10+3 = 14".

```ts
// src/dice/skillCheck.ts
export const skillCheckRollKind: RollKindDefinition<SkillCheckMetadata> = {
  kind: "skillCheck", // unqualified — the host prepends your plugin id

  // Narrows the persisted JSON (already JSON.parsed for you). Return null
  // when it doesn't match: that is how a roll written by an older version
  // of your plugin degrades to a plain row instead of throwing mid-render.
  parseMetadata: (raw) => (isSkillCheck(raw) ? raw : null),

  // The one place your system says how a roll went.
  describe: ({ groups, total, metadata }) => ({
    summary: attributeLabel(metadata.attribute), // shown in place of the raw label
    tier: "success", // or null — see below
    detail: `${total} against ${metadata.difficulty}`,
  }),
};

// On the root Plugin object. `rollKind()` erases the payload type at the
// array boundary while keeping it inside your two functions.
rollKinds: [rollKind(skillCheckRollKind)],
```

Then make the roll:

```ts
await onRollDice({
  kind: "skillCheck",
  metadata: { attribute: "wits", rating: 3, difficulty: 12, spentLight: false },
  groups: [{ count: 2, sides: 10 }],
  modifier: 3,
});
```

Four things to get right:

- **Never encode context into `label`.** `label` is a human note ("Handful
  of dice"), nothing more. Anything structured goes in `metadata`. A roll
  kind exists precisely so you don't have to smuggle JSON through the label.
- **Never store the outcome.** Re-derive it in `describe()` from the roll's
  persisted `groups`. Metadata carries only what the dice can't say — which
  attribute, at what rating, against which difficulty. One source of truth for
  the math means the log can never disagree with what the sheet showed.
- **`tier` is `null` for a roll with no notion of passing.** Damage rolls
  and consequence-table rolls have an outcome but not a pass/fail one;
  forcing them into a tier makes a mobile banner colour them as if they
  did. The four tiers (`critical`/`success`/`failure`/`fumble`) are a
  deliberately coarse cross-system bucket — collapse a finer ladder into
  them and keep the full wording in `detail`.
- **`describe()` must stay React-free.** It sits on the eager root export
  because non-UI surfaces (haptics, a mobile notification) need it too.
- **Check the dice on write, not just the payload.** `rollDice` is an
  ordinary mutation, so any member can send your kind with dice of their
  choosing. `describe()` reads the outcome off the dice in the light of the
  payload, and an honest payload over the wrong dice is still a forgery — a
  Wits check over two d1000 succeeds every time.
  Declare `validateWriteShape(metadata, { groups, modifier })` returning
  whether these are the dice that payload implies; the host refuses the roll
  otherwise. For a kind that always rolls one expression it is one line:

  ```ts
  validateWriteShape: (metadata, shape) =>
    matchesRollShape(shape, [{ count: 2, sides: 10 }], modifierOf(metadata)),
  ```

  Have `describe()` ask the same question of a stored row (`matchesRollShape`
  accepts a persisted roll's groups too) and answer with a null tier when it
  fails, so a row written before you added the check doesn't read as a
  result.

- **Check the payload's sheet values too, if it carries any.** A skill
  check's payload says which value it was rolled against, and a Player could
  send 9 for an attribute their character has at 3. Declare
  `verifySheetClaims(metadata, sheet)`: for a roll by a member who may not
  edit the world, the host hands it the saved `extensionValues` of the
  character the roll is linked to (which that member must own) and refuses
  the roll when it returns false. Writers are not checked. The sheet is your
  schema, so the lookup is yours — Lanternfall's is one line in `dice/skillCheck.ts`.
  Rolls of such a kind by a Player must be linked to an entity, and are made
  against the saved sheet, not an unsaved draft.

`describe()` alone gets you a legible row on every surface. If one of your
kinds has more to show than a summary and a line of detail, register a
`DICE_LOG_ENTRY` component **scoped to that kind**:

```ts
uiRegistration<DiceLogEntrySlotProps<SkillCheckMetadata>>({
  slot: PluginUISlot.DICE_LOG_ENTRY,
  rollKind: "skillCheck", // omit to serve every kind you declare
  component: () =>
    import("./SkillCheckLogEntry").then((m) => ({
      default: m.SkillCheckLogEntry,
    })),
});
```

It is handed the parsed metadata and the same `description` the host's own
badge would have shown, so it can present the outcome differently but never
contradict it. Registering one is an upgrade, not a requirement.

The host rejects a roll naming a kind no registered plugin declares, so a
typo fails at the mutation rather than persisting a row nothing can read.

---

## 9. Optional: UI slots

Named mount points `apps/web` knows how to lazily load a plugin component
into (`@campaignos/plugin-sdk/ui`'s `PluginUISlot`): `CHARACTER_SHEET`,
`NPC_STAT_BLOCK`, `DICE_ROLLER`, `DICE_LOG_ENTRY`, `COMBATANT_CARD`,
`COMBAT_SCENE` (optional: one view of the whole fight, above the roster). Not a
closed set — a plugin can register against a slot name `apps/web` doesn't
mount yet, it just won't render anywhere until `apps/web` adds the mount
point.

```ts
// src/ui/index.tsx
export const LANTERN_PLUGIN_UI: PluginUIRegistration[] = [
  uiRegistration<CharacterSheetSlotProps>({
    slot: PluginUISlot.CHARACTER_SHEET,
    entityType: "Lantern Wayfarer", // omit if one component serves every entityType you declare
    component: () =>
      import("./LanternSheet").then((m) => ({ default: m.LanternSheet })),
  }),
];
```

Use the SDK's `uiRegistration<TProps>()` helper so each `component` loader still
type-checks against its real slot props while the exported array stays the
framework-free `PluginUIRegistration[]` type `plugin-sdk` declares. Only set
`entityType` when more than one of your `entityExtensions` wants a component
in the _same_ slot — the consumer falls back to an `entityType`-less
registration otherwise.

This lives in the package's separate `./ui` subpath (its own
`tsconfig.ui.json`, its own `package.json` exports entry) — **never** on the
root `Plugin` object, for the same server-safety reason as theme assets.

---

## 10. Optional: seed data

`seed?: PluginSeed` on the root `Plugin` object feeds `pnpm seed`, standing
up a self-contained demo campaign:

```ts
seed: {
  campaign: { name: "The Unlit Mile" },
  async run(ctx: PluginSeedContext) {
    const id = await ctx.createEntity({ type: "wayfarer", category: "CHARACTER",
      entityType: "Lantern Wayfarer", name: "...", extensionValues: { ... } });
    // ctx.createRelationship(...), ctx.setPluginState(...)
  },
},
```

`ctx` is pure host callbacks (`createEntity`/`createRelationship`/
`setPluginState`) — the seed never imports `@campaignos/database` or touches
Prisma directly, same one-directional coupling as everything else in this
package.

---

## 11. Assemble the `Plugin` object

`src/plugin.ts`:

```ts
import { Plugin } from "@campaignos/plugin-sdk";

export const lanternPlugin: Plugin = {
  manifest: lanternManifest,
  entityExtensions: LANTERN_ENTITY_EXTENSIONS,
  rollKinds: [...],           // optional
  relationshipTypes: [...],   // optional
  eventTypes: [...],          // optional
  themes: LANTERN_THEMES,     // optional
  timerSoundPacks: [...],     // optional
  stateHandlers: [...],       // optional
  combat: lanternCombatExtension, // optional
  seed: lanternSeed,          // optional
};
```

`src/index.ts` re-exports everything the package's root subpath needs
(manifest, extensions, `plugin`, the state handler), mirroring
`lantern-plugin/src/index.ts`. Do **not** re-export `./ui` or `./theme-assets`
content from here — they're separate subpaths on purpose (steps 7 and 9), kept
out of the eagerly-imported, server-safe root build.

---

## 12. Wire it in — the only two files allowed to name a concrete plugin

1. **`packages/plugin-runtime/src/knownPlugins.ts`** — import your package's
   root export and add it to `KNOWN_PLUGINS`:

   ```ts
   import { yourPlugin } from "@campaignos/your-plugin";
   export const KNOWN_PLUGINS: Plugin[] = [lanternPlugin, yourPlugin];
   ```

2. **`apps/web/src/lib/knownPluginModules.ts`** — add an entry keyed by your
   plugin's manifest `id`, pointing at whichever browser-only subpaths you
   built:

   ```ts
   export const KNOWN_PLUGIN_MODULES: Record<string, KnownPluginModules> = {
     lanternfall: {
       ui: LANTERN_PLUGIN_UI,
       themeAssets: LANTERN_THEME_ASSETS,
       timerSoundAssets: LANTERN_TIMER_SOUND_ASSETS,
     },
     "your-system": {
       ui: YOUR_PLUGIN_UI,
       themeAssets: YOUR_THEME_ASSETS,
     },
   };
   ```

**Everywhere else in core is banned from importing `@campaignos/lantern-plugin`**
(or any `@campaignos/*-plugin`) — `apps/api`, the rest of `apps/web`,
`packages/domain`, `packages/database`, `packages/ui`, `plugin-sdk`, and
`plugin-runtime` outside `knownPlugins.ts`. This is enforced twice:
`eslint.pluginBoundary.js` (`@typescript-eslint/no-restricted-imports`,
type-only imports included) and `pluginBoundary.test.ts` in both `apps/api`
and `apps/web`, independent of lint. If core needs something your plugin
knows, that means `plugin-sdk` is missing an extension point — add one there
instead of reaching around the boundary.

---

## 13. Build, lint, test

```
pnpm install                                              # picks up the new workspace package
pnpm --filter @campaignos/your-plugin build
pnpm --filter @campaignos/your-plugin lint
pnpm --filter @campaignos/your-plugin test
pnpm --filter @campaignos/your-plugin typecheck:ui           # if any src/**/ui exists
pnpm --filter @campaignos/your-plugin typecheck:theme-assets # if theme assets exist
pnpm --filter @campaignos/your-plugin typecheck:timer-sound-assets # if it exists
pnpm turbo run lint build test                             # full repo, same as CI
```

No new boundary test is needed — `pluginBoundary.test.ts` in `apps/api`/
`apps/web` already asserts the import ban generically. A good first
end-to-end smoke check is simply that `createDefaultRegistry()`
(`plugin-runtime`) constructs without throwing once your plugin is in
`KNOWN_PLUGINS`: `PluginRegistry.register` runs `validatePlugin` and rejects
a duplicate manifest `id`, a duplicate `entityType`, or a duplicate theme
`key` against every already-registered plugin.

---

## Reference implementation

`packages/lantern-plugin` implements the extension points above in a small
package. When a contract here is underspecified, read the matching file there
before guessing.

Each `plugin-sdk` source file (`packages/plugin-sdk/src/**`) also carries its
own doc comment explaining why its contract is shaped the way it is — read
those alongside this guide, not instead of it, before extending the contract
itself.

---

## What NOT to do

- Don't import a concrete plugin (`@campaignos/*-plugin`) from anywhere in
  core except the two sanctioned files in step 12.
- Don't put a plugin's logic in core because it needs infrastructure
  (persistence, dice) — take that as a port/callback the host passes in
  (`PluginStateStore`, `rollDice`), the way steps 5–6 do.
- Don't add one `EntityFieldSchema` per item for a variable-length mechanic
  (skills, inventory, ...) — one JSON-encoded field, per step 3.
- Don't put a theme's stylesheet/icons or a UI component on the root
  `Plugin` object — they belong in the separate `./theme-assets`/`./ui`
  subpaths (steps 7 and 9), or `apps/api` ends up with React/CSS in its
  dependency graph.
- Don't build dynamic/runtime plugin discovery or a schema-merging compiler —
  out of scope until `packages/compiler` exists (see "Scope check" above).
- Don't call `Math.random()` for anything a player or Storyteller
  sees as a die roll — route it through the host's dice-roll mutation (via
  `rollDice`/`onRollDice`, depending on the context) so it lands in the
  shared campaign dice log.
- Don't encode a roll's context into its `label`, and don't store a roll's
  outcome. Declare a roll kind (step 8): context goes in `metadata`, the
  outcome is re-derived from the persisted dice. A label is prose.
