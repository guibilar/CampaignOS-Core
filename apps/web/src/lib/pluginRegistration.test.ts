import { describe, expect, it } from "vitest";
import { KNOWN_PLUGINS } from "@campaignos/plugin-runtime";
import { PluginUISlot } from "@campaignos/plugin-sdk/ui";
import {
  CHARACTER_SHEET_COMPONENTS,
  COMBATANT_CARD_COMPONENTS,
  KNOWN_PLUGIN_ENTITY_TYPES,
  findEntityExtension,
  pluginRelationshipInverses,
  pluginRelationshipLabels,
  pluginRelationshipTypes,
} from "./pluginUI";
import { CORE_INVERSE_LOOKUP, normalizeType } from "./relationshipDirection";
import { KNOWN_PLUGIN_MODULES } from "./knownPluginModules";
import { ALL_THEME_PRESETS, applyPluginTheme } from "./themeAssets";

// KNOWN_PLUGIN_MODULES is a hand-maintained id -> browser-modules map that
// mirrors KNOWN_PLUGINS. Nothing enforces the two stay in step, and every
// lookup through the map is written defensively (`?? []`, an early return for
// an unknown key), so a plugin present in one and forgotten in the other
// doesn't fail — its sheet, its combat card or its theme simply never
// appears. These assertions are what turns that silence into a failure.
describe("plugin registration maps stay in step with KNOWN_PLUGINS", () => {
  const declaredEntityTypes = KNOWN_PLUGINS.flatMap((plugin) =>
    (plugin.entityExtensions ?? []).map((extension) => extension.entityType),
  );

  it("registers a character sheet for every declared entity type", () => {
    const missing = declaredEntityTypes.filter(
      (entityType) => !CHARACTER_SHEET_COMPONENTS[entityType],
    );
    expect(missing).toEqual([]);
  });

  it("registers a combatant card for every declared entity type", () => {
    const missing = declaredEntityTypes.filter(
      (entityType) => !COMBATANT_CARD_COMPONENTS[entityType],
    );
    expect(missing).toEqual([]);
  });

  it("exposes every declared entity type as a form suggestion", () => {
    expect(
      KNOWN_PLUGIN_ENTITY_TYPES.map((entry) => entry.entityType).sort(),
    ).toEqual([...declaredEntityTypes].sort());
  });

  it("resolves every declared entity type back to its extension", () => {
    for (const entityType of declaredEntityTypes) {
      expect(findEntityExtension(entityType), entityType).toBeDefined();
    }
  });

  it("offers every plugin theme as a selectable preset", () => {
    const presetKeys = new Set(ALL_THEME_PRESETS.map((preset) => preset.key));
    for (const plugin of KNOWN_PLUGINS) {
      for (const theme of plugin.themes ?? []) {
        expect(presetKeys.has(theme.key), theme.key).toBe(true);
      }
    }
  });

  it("finds assets for every plugin theme", async () => {
    // applyPluginTheme returns silently for a key KNOWN_PLUGIN_MODULES
    // doesn't cover, so the injected <style> is the only proof the theme is
    // wired at all. Its CONTENT is not asserted here: the stylesheets are
    // `?raw` imports, which this app's vitest config doesn't transform (the
    // lantern-plugin package's own config does, and its theme-assets test covers
    // what they contain).
    for (const plugin of KNOWN_PLUGINS) {
      for (const theme of plugin.themes ?? []) {
        await applyPluginTheme(theme.key);
        expect(
          document.head.querySelector(
            `style[data-plugin-theme="${theme.key}"]`,
          ),
          `${theme.key} has no theme assets in KNOWN_PLUGIN_MODULES`,
        ).not.toBeNull();
      }
    }
  });
});

// Driven off KNOWN_PLUGIN_MODULES rather than one named plugin's exports, so
// a second plugin is covered the moment it is added instead of being silently
// skipped.
describe.each(Object.entries(KNOWN_PLUGIN_MODULES))(
  "plugin UI registrations (%s)",
  (pluginId, modules) => {
    const registrations = modules.ui ?? [];

    it("never registers a slot against an entity type its plugin doesn't declare", () => {
      const plugin = KNOWN_PLUGINS.find((p) => p.manifest.id === pluginId);
      expect(plugin, `${pluginId} is not in KNOWN_PLUGINS`).toBeDefined();
      const declared = new Set(
        (plugin?.entityExtensions ?? []).map(
          (extension) => extension.entityType,
        ),
      );
      for (const registration of registrations) {
        if (registration.entityType) {
          expect(
            declared.has(registration.entityType),
            `${registration.slot} -> ${registration.entityType}`,
          ).toBe(true);
        }
      }
    });

    it("loads every registered component", async () => {
      for (const registration of registrations) {
        const loaded = await registration.component();
        expect(typeof loaded.default, `${registration.slot}`).toBe("function");
      }
    });

    it("registers something for every slot the app looks up", () => {
      const slots = new Set(registrations.map((r) => r.slot));
      expect(slots.has(PluginUISlot.CHARACTER_SHEET)).toBe(true);
      expect(slots.has(PluginUISlot.COMBATANT_CARD)).toBe(true);
      expect(slots.has(PluginUISlot.DICE_LOG_ENTRY)).toBe(true);
    });
  },
);

// Relationship types are the one part of a plugin's vocabulary that is NOT
// unique per plugin: PluginRegistry.register rejects a duplicate entityType
// or theme key across plugins, but MEMBER_OF/ALLY_OF/ENEMY_OF are ordinary
// words every system wants. A merged table therefore silently resolves them
// to whichever plugin registered last — which for `inverseOf` means an
// incoming row can be worded as if the edge ran the other way.
describe("plugin relationship vocabulary is scoped to one system", () => {
  it("returns only the declaring plugin's types for its own system", () => {
    for (const plugin of KNOWN_PLUGINS) {
      const owners = new Set(
        pluginRelationshipTypes(plugin.manifest.id).map(
          (type) => type.pluginId,
        ),
      );

      expect([...owners], plugin.manifest.id).toEqual(
        (plugin.relationshipTypes ?? []).length > 0 ? [plugin.manifest.id] : [],
      );
    }
  });

  it("lends a plugin's wording to no other system", () => {
    for (const plugin of KNOWN_PLUGINS) {
      for (const definition of plugin.relationshipTypes ?? []) {
        const key = normalizeType(definition.type);

        expect(
          pluginRelationshipLabels(plugin.manifest.id).get(key),
          `${plugin.manifest.id}:${definition.type}`,
        ).toBe(definition.label?.trim());

        for (const other of KNOWN_PLUGINS) {
          // A type the other plugin declares itself is its own business —
          // this is about one system answering for another's.
          if (
            other.manifest.id === plugin.manifest.id ||
            (other.relationshipTypes ?? []).some(
              (candidate) => normalizeType(candidate.type) === key,
            )
          ) {
            continue;
          }

          expect(
            pluginRelationshipLabels(other.manifest.id).has(key),
            `${other.manifest.id} should not label ${plugin.manifest.id}'s ${definition.type}`,
          ).toBe(false);
          expect(
            pluginRelationshipInverses(other.manifest.id).get(key) ??
              CORE_INVERSE_LOOKUP.get(key),
            `${other.manifest.id} should not invert ${plugin.manifest.id}'s ${definition.type}`,
          ).toBe(CORE_INVERSE_LOOKUP.get(key));
        }
      }
    }
  });

  it("contributes nothing to a campaign with no declared system", () => {
    // Both the "core only" campaign and the still-loading one, which the
    // theme picker also treats alike. Core's own inverses survive — they are
    // not a plugin's to withhold.
    for (const systemId of [null, undefined]) {
      expect(pluginRelationshipTypes(systemId)).toEqual([]);
      expect(pluginRelationshipLabels(systemId).size).toBe(0);
      expect(pluginRelationshipInverses(systemId)).toEqual(CORE_INVERSE_LOOKUP);
    }
  });
});
