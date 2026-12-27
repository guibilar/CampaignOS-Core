import { lazy } from "react";
import type { ComponentType, LazyExoticComponent } from "react";
import { findRollKind, KNOWN_PLUGINS } from "@campaignos/plugin-runtime";
import { PluginUISlot } from "@campaignos/plugin-sdk/ui";
import type {
  CharacterSheetSlotProps,
  CombatantCardSlotProps,
  CombatSceneSlotProps,
  DiceLogEntrySlotProps,
  PluginUIRegistration,
} from "@campaignos/plugin-sdk/ui";
import type {
  EntityExtension,
  RelationshipTypeDefinition,
  RollKindDescription,
} from "@campaignos/plugin-sdk";
import { normalizeDiceRollGroups } from "./diceRollGroups";
import type { WireDiceRoll } from "./diceRollGroups";
import { KNOWN_PLUGIN_MODULES } from "./knownPluginModules";
import { buildRelationshipLabelLookup } from "./relationshipTypeLabel";
import type { RelationshipLabelLookup } from "./relationshipTypeLabel";
import { buildInverseLookup } from "./relationshipDirection";
import type { InverseLookup } from "./relationshipDirection";

// A plugin's ./ui registrations, or none. PluginUIRegistration carries no
// plugin id of its own, so the association lives in knownPluginModules.ts —
// see there for why it can't hang off the Plugin object itself. Untyped by
// a single slot's props here (a plugin's array can mix
// CHARACTER_SHEET/DICE_LOG_ENTRY/etc registrations) — each lookup below
// narrows to the concrete prop type for the one slot it's building.
function uiFor(pluginId: string): PluginUIRegistration[] {
  return KNOWN_PLUGIN_MODULES[pluginId]?.ui ?? [];
}

// PluginUIRegistration's component type is deliberately React-free (returns
// `unknown`, not `ReactNode`) so plugin-sdk stays framework-free — apps/web
// is the one place that knows the real component shape.
type CharacterSheetLoader = () => Promise<{
  default: ComponentType<CharacterSheetSlotProps>;
}>;
type DiceLogEntryLoader = () => Promise<{
  default: ComponentType<DiceLogEntrySlotProps>;
}>;
type CombatantCardLoader = () => Promise<{
  default: ComponentType<CombatantCardSlotProps>;
}>;
type CombatSceneLoader = () => Promise<{
  default: ComponentType<CombatSceneSlotProps>;
}>;

// Precomputed once at module scope, keyed directly by entity.type — same
// pattern as windowCatalog.ts/LazyNoteWindows.tsx (lazy() called exactly
// once per component, never inside a render function).
// CharacterSheetSection reads this as a plain object lookup
// (`CHARACTER_SHEET_COMPONENTS[type]`), not a function call, so the JSX
// tag it renders is always the same reference for a given entity.type —
// nothing is constructed during render.
// Each entityExtension picks its own registration: an exact entityType match
// (e.g. Lanternfall's "NPC" stat block vs its "Wayfarer" sheet, both registered
// against CHARACTER_SHEET) wins over an entityType-less registration, which
// is the fallback for a plugin that registers one component shared across
// every entityType it declares.
export const CHARACTER_SHEET_COMPONENTS: Record<
  string,
  LazyExoticComponent<ComponentType<CharacterSheetSlotProps>>
> = Object.fromEntries(
  KNOWN_PLUGINS.flatMap((plugin) => {
    const registrations = uiFor(plugin.manifest.id).filter(
      (candidate) => candidate.slot === PluginUISlot.CHARACTER_SHEET,
    );
    return (plugin.entityExtensions ?? []).flatMap((extension) => {
      const registration =
        registrations.find(
          (candidate) => candidate.entityType === extension.entityType,
        ) ?? registrations.find((candidate) => !candidate.entityType);
      if (!registration) {
        return [];
      }
      const Component = lazy(
        registration.component as unknown as CharacterSheetLoader,
      );
      return [[extension.entityType, Component] as const];
    });
  }),
);

// Same precomputation as CHARACTER_SHEET_COMPONENTS, for
// PluginUISlot.DICE_LOG_ENTRY — but keyed by QUALIFIED ROLL KIND
// ("lanternfall:skillCheck"), not by entityType.
//
// A roll's kind is what says how to read it. Keying by entityType meant one
// component per character type, left to sniff every roll's label to work out
// which of its plugin's roll formats it had been handed — and meant an NPC's
// skill check and an Wayfarer's, which are the same roll, could be served
// differently or (as with Lanternfall's NPCs) not at all. Most rolls have no
// registered kind, and those never reach a plugin component: they get the
// host's own badge, or plain text.
export const DICE_LOG_COMPONENTS: Record<
  string,
  LazyExoticComponent<ComponentType<DiceLogEntrySlotProps>>
> = Object.fromEntries(
  KNOWN_PLUGINS.flatMap((plugin) => {
    const registrations = uiFor(plugin.manifest.id).filter(
      (candidate) => candidate.slot === PluginUISlot.DICE_LOG_ENTRY,
    );
    if (registrations.length === 0) {
      return [];
    }
    return (plugin.rollKinds ?? []).flatMap((definition) => {
      // An exact rollKind registration wins over a kind-less one, which is
      // the plugin's "one renderer for all my kinds" fallback — same
      // precedence CHARACTER_SHEET_COMPONENTS applies to entityType.
      const registration =
        registrations.find(
          (candidate) => candidate.rollKind === definition.kind,
        ) ?? registrations.find((candidate) => !candidate.rollKind);
      if (!registration) {
        return [];
      }
      const Component = lazy(
        registration.component as unknown as DiceLogEntryLoader,
      );
      return [[`${plugin.manifest.id}:${definition.kind}`, Component] as const];
    });
  }),
);

// Same precomputation as DICE_LOG_COMPONENTS, for
// PluginUISlot.COMBATANT_CARD — mounted by CombatWindow per participant row
// in place of a plain name+HP fallback whenever a plugin registered a card
// renderer for that entityType.
export const COMBATANT_CARD_COMPONENTS: Record<
  string,
  LazyExoticComponent<ComponentType<CombatantCardSlotProps>>
> = Object.fromEntries(
  KNOWN_PLUGINS.flatMap((plugin) => {
    const registration = uiFor(plugin.manifest.id).find(
      (candidate) => candidate.slot === PluginUISlot.COMBATANT_CARD,
    );
    if (!registration) {
      return [];
    }
    const Component = lazy(
      registration.component as unknown as CombatantCardLoader,
    );
    return (plugin.entityExtensions ?? []).map(
      (extension) => [extension.entityType, Component] as const,
    );
  }),
);

// Same precomputation again, for PluginUISlot.COMBAT_SCENE — keyed by plugin
// id, because a scene shows the whole fight and a campaign's system names the
// one plugin that runs it. Most plugins register none.
export const COMBAT_SCENE_COMPONENTS: Partial<
  Record<string, LazyExoticComponent<ComponentType<CombatSceneSlotProps>>>
> = Object.fromEntries(
  KNOWN_PLUGINS.flatMap((plugin) => {
    const registration = uiFor(plugin.manifest.id).find(
      (candidate) => candidate.slot === PluginUISlot.COMBAT_SCENE,
    );
    return registration
      ? [
          [
            plugin.manifest.id,
            lazy(registration.component as unknown as CombatSceneLoader),
          ] as const,
        ]
      : [];
  }),
);

// Suggestions for EntityFormWindow's freeform `type` field (native
// `<input list>`/`<datalist>`, same pattern as
// relationshipTypeSuggestions.ts) — surfaces "Wayfarer" etc. as a known
// option without forcing a fixed enum, since Entity.type stays an open
// string for every non-plugin entity too. Carries pluginId so a suggestion
// list can be narrowed to the current campaign's own declared system (see
// EntityFormWindow/SettingsTab) — offering a type the server is guaranteed
// to reject is worse than not suggesting it.
export const KNOWN_PLUGIN_ENTITY_TYPES: {
  entityType: string;
  category: string;
  pluginId: string;
}[] = KNOWN_PLUGINS.flatMap((plugin) =>
  (plugin.entityExtensions ?? []).map((extension) => ({
    entityType: extension.entityType,
    category: extension.category,
    pluginId: plugin.manifest.id,
  })),
);

// The counterpart for Relationship.type — feeds the form's suggestion list
// (relationshipTypeSuggestions.ts), the labels every surface reads a type
// back through, and the inverse lookup that lets an entity's Relationships
// tab word an incoming edge from its own end (relationshipDirection.ts).
// Each entry is tagged with its owning plugin (RelationshipTypeDefinition
// itself carries no plugin id), same as KNOWN_PLUGIN_ENTITY_TYPES above.
//
// Not exported: every consumer must go through the system-scoped accessors
// below. Handing out the merged table is what let one plugin's wording and
// `inverseOf` answer for another system's campaign — and an unscoped read is
// indistinguishable from a scoped one at the call site, so the fix is to
// make the unscoped read unavailable rather than to remember not to do it.
const KNOWN_PLUGIN_RELATIONSHIP_TYPES: (RelationshipTypeDefinition & {
  pluginId: string;
})[] = KNOWN_PLUGINS.flatMap((plugin) =>
  (plugin.relationshipTypes ?? []).map((type) => ({
    ...type,
    pluginId: plugin.manifest.id,
  })),
);

/**
 * The plugin relationship vocabulary a campaign on `systemId` may see.
 *
 * Unlike `entityType` (which PluginRegistry.register keeps unique across
 * plugins) a relationship type is shared vocabulary: Lanternfall declares MEMBER_OF,
 * ALLY_OF and ENEMY_OF, and any second system worth having declares most of
 * them too — with its own wording and, quite possibly, its own `inverseOf`.
 * Read globally, whichever plugin happened to be registered last would win,
 * and a campaign would be shown a foreign system's reading of its own edges.
 *
 * So this is the same gate `findEntityExtension`, `describeRoll` and
 * `themePresetsForSystem` apply. `systemId: null` ("core only") and
 * `undefined` (still loading) both contribute nothing, matching what the
 * theme picker does with the same values.
 */
export function pluginRelationshipTypes(
  systemId: string | null | undefined,
): (RelationshipTypeDefinition & { pluginId: string })[] {
  if (!systemId) {
    return [];
  }
  return KNOWN_PLUGIN_RELATIONSHIP_TYPES.filter(
    (type) => type.pluginId === systemId,
  );
}

// Memoized per system rather than per component: KNOWN_PLUGINS is a static
// import list, so a given systemId's table can't change while the app is
// running, and these are read from render paths (every relationship row, every
// graph edge) that would otherwise rebuild the same Map on each pass.
const RELATIONSHIP_LABELS_BY_SYSTEM = new Map<
  string,
  RelationshipLabelLookup
>();
const RELATIONSHIP_INVERSES_BY_SYSTEM = new Map<string, InverseLookup>();

// A single cache key for both "no system" cases — they produce the same
// (core-only) answer, and `null`/`undefined` can't both be Map keys sensibly.
const NO_SYSTEM = "";

/**
 * The other half of a definition that had no reader: `label`. Everywhere a
 * relationship type is shown goes through this, so a plugin's "Commanded by"
 * reaches the reader instead of its own COMMANDED_BY constant — but only in a
 * campaign that declared that plugin. See pluginRelationshipTypes.
 */
export function pluginRelationshipLabels(
  systemId: string | null | undefined,
): RelationshipLabelLookup {
  const key = systemId ?? NO_SYSTEM;
  const cached = RELATIONSHIP_LABELS_BY_SYSTEM.get(key);
  if (cached) {
    return cached;
  }
  const built = buildRelationshipLabelLookup(pluginRelationshipTypes(systemId));
  RELATIONSHIP_LABELS_BY_SYSTEM.set(key, built);
  return built;
}

/**
 * `inverseOf`, scoped the same way — and for a sharper reason than the labels
 * are. An inverse decides how an INCOMING edge is worded from this entity's
 * end, so a foreign plugin's mapping doesn't just mislabel a row, it can
 * reverse what the row claims. The core mappings are always included
 * (buildInverseLookup seeds them).
 */
export function pluginRelationshipInverses(
  systemId: string | null | undefined,
): InverseLookup {
  const key = systemId ?? NO_SYSTEM;
  const cached = RELATIONSHIP_INVERSES_BY_SYSTEM.get(key);
  if (cached) {
    return cached;
  }
  const built = buildInverseLookup(pluginRelationshipTypes(systemId));
  RELATIONSHIP_INVERSES_BY_SYSTEM.set(key, built);
  return built;
}

/**
 * The plugin extension for `entityType`, if any is registered — and, when
 * `systemId` is passed, only if that extension's owning plugin matches it.
 *
 * `systemId` is optional (not just nullable) on purpose: most callers here
 * predate the campaign-system gate and only need "does a sheet schema exist
 * for this type at all" (e.g. building a create-entity form's createOnly
 * fields before the campaign's own type has even been chosen). Callers that
 * render plugin-specific UI for an *existing* entity — the character sheet,
 * combatant card, dice-log line, roll classification — should pass the
 * current campaign's systemId, so a leftover or system-switched mismatched
 * entity (see the plugin-leak fix in EntityService) falls back to plain
 * rendering instead of a foreign plugin's UI. Server-side creation is
 * already blocked; this is display-layer hardening for data that predates
 * that fix or a campaign whose system changed after the entity was made.
 */
export function findEntityExtension(
  entityType: string,
  systemId?: string | null,
): EntityExtension | undefined {
  for (const plugin of KNOWN_PLUGINS) {
    const extension = plugin.entityExtensions?.find(
      (candidate) => candidate.entityType === entityType,
    );
    if (extension) {
      return systemId === undefined || plugin.manifest.id === systemId
        ? extension
        : undefined;
    }
  }
  return undefined;
}

/**
 * Namespaces a roll kind with the id of the plugin that owns `entityType`,
 * turning the unqualified `"skillCheck"` a plugin declares into the
 * `"lanternfall:skillCheck"` that gets persisted.
 *
 * A plugin never writes its own id into a roll: it doesn't have to know it,
 * and two plugins are free to use the same short kind name. The host knows
 * which plugin's sheet or card the roll came from — that is exactly what
 * `entityType` identifies — so the qualifying happens here, the same split
 * PluginStateStore uses to bind `pluginId` for a state handler.
 *
 * Returns null when no plugin owns the type (or one owned by a different
 * system than `systemId`); the roll is then persisted with no kind at all
 * rather than one nothing can decode.
 */
export function qualifyRollKind(
  entityType: string | null | undefined,
  kind: string,
  systemId?: string | null,
): string | null {
  if (!entityType) {
    return null;
  }
  for (const plugin of KNOWN_PLUGINS) {
    const owns = plugin.entityExtensions?.some(
      (candidate) => candidate.entityType === entityType,
    );
    if (owns) {
      return systemId === undefined || plugin.manifest.id === systemId
        ? `${plugin.manifest.id}:${kind}`
        : null;
    }
  }
  return null;
}

export interface DescribedRoll {
  // The qualified kind, so a caller can look up a bespoke renderer for it.
  kind: string;
  // Already run through the kind's own parseMetadata — the shape that
  // kind's DICE_LOG_ENTRY component expects, if it has one.
  metadata: unknown;
  description: RollKindDescription;
}

/**
 * What a roll IS, according to the plugin that made it.
 *
 * This is the single read path for a kinded roll, and every surface that
 * shows one goes through it: the desktop dice log, the entity window's Rolls
 * tab, the mobile drawer, the status-bar banner, the roll haptics. That is
 * the point — the outcome each of those shows is one `describe()` call, not
 * a per-surface re-derivation that can drift.
 *
 * Returns null when the roll has no kind (an ad hoc roll), when no
 * registered plugin declares that kind, when the campaign's declared system
 * doesn't own it, or when the stored payload doesn't match what the kind
 * expects any more. In every one of those cases the caller falls back to the
 * roll's own `label` — which is now always prose, never an encoded payload.
 */
export function describeRoll(
  roll: WireDiceRoll & { kind?: string | null; metadataJson?: string | null },
  systemId?: string | null,
): DescribedRoll | null {
  if (!roll.kind) {
    return null;
  }

  const registered = findRollKind(KNOWN_PLUGINS, roll.kind);
  // Scoped by systemId for the same reason findEntityExtension is: a
  // campaign that has switched systems shouldn't render a foreign plugin's
  // reading of a leftover roll.
  if (
    !registered ||
    (systemId !== undefined && registered.pluginId !== systemId)
  ) {
    return null;
  }

  let raw: unknown = null;
  if (roll.metadataJson) {
    try {
      raw = JSON.parse(roll.metadataJson);
    } catch {
      // The API validates this on write, so a payload that doesn't parse
      // means data older than that validation. Falls back to the label.
      return null;
    }
  }

  const metadata = registered.definition.parseMetadata(raw);
  if (metadata === null) {
    return null;
  }

  return {
    kind: roll.kind,
    metadata,
    description: registered.definition.describe({
      label: roll.label,
      groups: normalizeDiceRollGroups(roll.groups),
      modifier: roll.modifier,
      total: roll.total,
      metadata,
    }),
  };
}
