import {
  clearAllChromeIconOverrides,
  setChromeIconOverride,
} from "@campaignos/ui";
import type { PluginThemeAssets } from "@campaignos/plugin-sdk/theme-assets";
import type { ChromeIconOverrideComponent } from "@campaignos/ui";
import { KNOWN_PLUGIN_MODULES } from "./knownPluginModules";

// Re-exported so the picker UIs that already load this module for
// applyPluginTheme keep a single import. Callers that only need the metadata
// should import from ./themePresets directly and skip the asset graph above.
export {
  ALL_THEME_PRESETS,
  themePresetsForSystem,
  themeSwatch,
} from "./themePresets";

// Every registered plugin's theme assets, flattened by theme key. The plugin
// id association lives in knownPluginModules.ts alongside the ./ui one — see
// there for why neither can hang off the Plugin object itself.
const ASSETS_BY_KEY: Record<string, PluginThemeAssets> = Object.fromEntries(
  Object.values(KNOWN_PLUGIN_MODULES).flatMap((modules) =>
    (modules.themeAssets ?? []).map((assets) => [assets.key, assets] as const),
  ),
);

let activeKey: string | null = null;
let activeStyleEl: HTMLStyleElement | null = null;
let activeFontFaces: FontFace[] = [];
// Bumped by every teardown, and so by every apply. An in-flight apply checks
// it after each await: comparing keys alone let a call for A that was torn
// down and re-applied as A (a preset switched away and back, or StrictMode's
// effect replay) finish alongside the fresh one, injecting a second
// stylesheet the next teardown never removes.
let generation = 0;

function teardown(): void {
  generation += 1;
  activeStyleEl?.remove();
  activeStyleEl = null;
  for (const face of activeFontFaces) {
    document.fonts.delete(face);
  }
  activeFontFaces = [];
  clearAllChromeIconOverrides();
  activeKey = null;
}

/**
 * A FontFace `source` descriptor for a URL. Quoted and escaped: a bundler URL
 * or data: URI with a space, a parenthesis or a quote in it otherwise breaks
 * the url() token and the face never loads.
 */
export function fontFaceSource(url: string): string {
  const escaped = url
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, "\\A ");
  return `url("${escaped}")`;
}

// Lazily loads and injects a plugin theme's stylesheet/fonts/chrome-icon
// overrides when `key` names one (a no-op for a built-in preset key, which
// isn't in ASSETS_BY_KEY), tearing down whatever was previously injected
// first — there's only ever one active plugin theme at a time app-wide.
// Safe to call on every render of the effect that resolves the active
// preset key; repeat calls with the same key are a no-op.
export async function applyPluginTheme(key: string): Promise<void> {
  if (activeKey === key) {
    return;
  }
  teardown();

  // hasOwn rather than a bare truthiness check on the lookup: `key` is a
  // user-supplied string (the per-user personal theme override, which the
  // workspace mutation stores unvalidated), and Object.fromEntries builds a
  // map with the normal Object prototype. `"constructor"` — or "toString",
  // "valueOf" … — would otherwise resolve to an inherited function, pass the
  // guard, and blow up on `assets.stylesheet()` *after* teardown() had already
  // stripped the active theme, leaving the desktop unstyled.
  if (!Object.hasOwn(ASSETS_BY_KEY, key)) {
    return;
  }

  const assets = ASSETS_BY_KEY[key];
  activeKey = key;
  const mine = generation;

  let css: string;
  try {
    ({ default: css } = await assets.stylesheet());
  } catch {
    // A chunk that fails to load (a stale chunk after a deploy, a dropped
    // connection) used to leave `activeKey` set with nothing applied, so
    // every later apply of the same key returned early and the theme never
    // came back until a different one was picked. Clearing it lets the next
    // apply — useCampaignTheme retries on `online` and on the tab becoming
    // visible again — try again; the caller
    // fires and forgets, so this mustn't reject either.
    if (generation === mine) {
      teardown();
    }
    return;
  }
  if (generation !== mine) {
    return; // superseded by another call while this one was loading
  }
  const styleEl = document.createElement("style");
  styleEl.dataset.pluginTheme = key;
  styleEl.textContent = css;
  document.head.appendChild(styleEl);
  activeStyleEl = styleEl;

  for (const font of assets.fonts ?? []) {
    let source: string;
    try {
      source = await font.source();
    } catch {
      continue;
    }
    if (generation !== mine) {
      return;
    }
    const face = new FontFace(font.family, fontFaceSource(source), {
      weight: font.weight,
      style: font.style,
    });
    // A font that fails to load is skipped, not fatal: rejecting here left
    // the theme's icons unregistered and an unhandled rejection behind,
    // since the caller fires this and forgets it.
    try {
      await face.load();
    } catch {
      continue;
    }
    if (generation !== mine) {
      return;
    }
    document.fonts.add(face);
    activeFontFaces.push(face);
  }

  for (const icon of assets.icons ?? []) {
    let Component: unknown;
    try {
      ({ default: Component } = await icon.component());
    } catch {
      // The lucide fallback stays in place for this one icon.
      continue;
    }
    if (generation !== mine) {
      return;
    }
    setChromeIconOverride(
      icon.name,
      Component as unknown as ChromeIconOverrideComponent,
    );
  }
}

export function teardownPluginTheme(): void {
  teardown();
}
