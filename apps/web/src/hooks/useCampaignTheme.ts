import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useQuery } from "urql";

import { useLiveRefresh } from "../lib/LiveUpdatesContext";
import { DEFAULT_THEME_PRESET_KEY } from "@campaignos/ui";

import { CampaignThemeDocument } from "../gql/graphql";
import { resolveUploadUrl } from "../lib/apiOrigin";
import { applyPluginTheme, teardownPluginTheme } from "../lib/themeAssets";
import { ALL_THEME_PRESETS, themePresetsForSystem } from "../lib/themePresets";
import { setTimerSoundStyle } from "../lib/timerSound";
import {
  isKnownTimerSoundStyleKey,
  timerSoundStylesForSystem,
} from "../lib/timerSoundStyles";
import { useCrossTabStorage } from "../lib/crossTabStorage";
import { markLocalWorkspaceWrite } from "../lib/workspaceClock";
import type { WorkspaceThemeOverride } from "./useWorkspaceStateSync";

// Builds a `url("...")` CSS value that can't break out of its own function
// even if the URL contains a stray `)`, `;`, quote, or newline. The URL is
// emitted as a double-quoted CSS string, so only the characters that would
// terminate that string need escaping: backslash, double-quote, and
// newlines (raw newlines are invalid inside a CSS string). Everything else,
// including `)` and `;`, is inert once quoted — defense-in-depth against a
// crafted backgroundImage path.
export function cssUrl(url: string): string {
  const escaped = url
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, "\\A ");
  return `url("${escaped}")`;
}

export interface PersonalThemeOverride {
  presetKey?: string;
  hideCampaignBackground?: boolean;
  // Kept structurally assignable to WorkspaceThemeOverride
  // (Record<string, unknown> | null), which travels as an opaque JSON blob
  // through useWorkspaceStateSync.
  [key: string]: unknown;
}

// Resolves the campaign owner's default theme (KAN-142's CampaignTheme,
// gated by MANAGE_CAMPAIGN_SETTINGS) against this member's personal override
// (persisted in WorkspaceState.layout's sibling `theme` field), then applies
// the result to the document — [data-preset] alongside the existing
// [data-theme], and a CSS var for the desktop background image. Also hands
// back the override + a setter/hydrator so CampaignDesktopPage can fold it
// into the same debounced useWorkspaceStateSync save as layout/recentIds.
// The override lives in localStorage like every other workspace field, not
// only in memory. useWorkspaceStateSync skips hydration whenever this
// browser's last local write is newer than the server snapshot — which a
// mount-time layout prune or clamp alone is enough to cause — and the other
// fields survive that because they load from storage. The override used not
// to: it came up null, and the next save sent that null to the server.
function storageKey(campaignId: string): string {
  return `campaignos:theme-override:${campaignId}`;
}

function loadOverride(campaignId: string): PersonalThemeOverride | null {
  try {
    const raw = localStorage.getItem(storageKey(campaignId));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as PersonalThemeOverride)
      : null;
  } catch {
    return null;
  }
}

function storeOverride(
  campaignId: string,
  override: PersonalThemeOverride | null,
): void {
  try {
    if (override) {
      localStorage.setItem(storageKey(campaignId), JSON.stringify(override));
    } else {
      localStorage.removeItem(storageKey(campaignId));
    }
  } catch {
    // Storage full or blocked — the in-memory value still applies, and the
    // server sync still carries it up.
  }
}

// The preset this campaign last resolved to in this browser. Used as the
// campaign default's stand-in until the CampaignTheme query answers — without
// it every load painted the built-in default first and only then the
// campaign's own preset (two steps for a plugin theme, whose stylesheet loads
// lazily after that).
function lastPresetKey(campaignId: string): string {
  return `campaignos:theme-last-preset:${campaignId}`;
}

function loadLastPreset(campaignId: string): string | null {
  try {
    return localStorage.getItem(lastPresetKey(campaignId));
  } catch {
    return null;
  }
}

function storeLastPreset(campaignId: string, presetKey: string): void {
  try {
    localStorage.setItem(lastPresetKey(campaignId), presetKey);
  } catch {
    // Not cached; the next load flashes the default first, as before.
  }
}

/**
 * The first candidate key this campaign may actually wear. A plugin theme only
 * applies in a campaign of that plugin's own system — the same rule the server
 * holds `setCampaignThemePreset` to and the pickers offer by. Two keys reach
 * here without that check: a personal override (stored unvalidated in the
 * workspace blob, and kept in localStorage across campaigns' lifetimes) and a
 * campaign default left behind when the owner later changed the campaign's
 * system. Either would otherwise inject another system's stylesheet and chrome
 * icons. `systemId === undefined` means the campaign is still loading, and
 * nothing is filtered then, so a campaign wearing its own plugin theme doesn't
 * flash to the default on every load.
 */
export function resolveThemePresetKey(
  candidates: readonly (string | null | undefined)[],
  systemId: string | null | undefined,
): string {
  const allowed =
    systemId === undefined
      ? null
      : new Set(themePresetsForSystem(systemId).map((preset) => preset.key));
  const known = new Set(ALL_THEME_PRESETS.map((preset) => preset.key));

  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }
    // An unknown key (a removed plugin's) is still passed through while
    // loading, as before — [data-preset] simply matches nothing.
    if (allowed === null || (known.has(candidate) && allowed.has(candidate))) {
      return candidate;
    }
  }

  return DEFAULT_THEME_PRESET_KEY;
}

/**
 * The timer sound style a campaign may actually play. Same rule as
 * resolveThemePresetKey: a plugin's pack only plays in a campaign of that
 * plugin's own system (what the picker offers and the server accepts), so a
 * key left behind when the owner changed the campaign's system falls back to
 * "default" instead of ringing another system's chime. An unknown key (a
 * removed plugin's pack) falls back too. Nothing is filtered while the
 * campaign's system is still loading.
 */
export function resolveTimerSoundKey(
  key: string | null | undefined,
  systemId: string | null | undefined,
): string {
  if (!key || !isKnownTimerSoundStyleKey(key)) {
    return "default";
  }
  if (systemId === undefined) {
    return key;
  }
  return timerSoundStylesForSystem(systemId).some((style) => style.key === key)
    ? key
    : "default";
}

export function useCampaignTheme(campaignId: string, systemId?: string | null) {
  const [{ data }, reexecuteTheme] = useQuery({
    query: CampaignThemeDocument,
    variables: { campaignId },
    pause: !campaignId,
  });

  // A theme is the one campaign setting whose change is meant to be *seen* —
  // the Storyteller picks a preset for the table, not for themselves. It rides
  // the same CAMPAIGN ping as the campaign row rather than a channel of its
  // own; see lib/LiveUpdatesContext.
  useLiveRefresh(
    ["CAMPAIGN"],
    useCallback(
      () => reexecuteTheme({ requestPolicy: "network-only" }),
      [reexecuteTheme],
    ),
  );
  const campaignTheme = data?.campaignTheme ?? null;
  // Undefined until the query has answered at all (null afterwards means the
  // campaign has no theme row, which is a real answer: the default).
  const themeLoaded = data !== undefined;
  const [cachedPreset] = useState(() =>
    campaignId ? loadLastPreset(campaignId) : null,
  );

  const [override, setOverrideState] = useState<PersonalThemeOverride | null>(
    () => loadOverride(campaignId),
  );

  const hydrateFromServer = useCallback(
    (theme: WorkspaceThemeOverride) => {
      const next = (theme as PersonalThemeOverride | null) ?? null;
      storeOverride(campaignId, next);
      setOverrideState(next);
    },
    [campaignId],
  );

  // Marks this as a genuine local write, same clock useDesktopLayout and
  // useRecentEntities already stamp on their own changes — so if
  // useWorkspaceStateSync's initial hydration resolves late (after a user
  // has already picked a preset in that window), its staleness guard
  // correctly treats this click as newer than the snapshot and skips
  // overwriting it, instead of silently reverting the pick a moment after
  // it visibly applied.
  const overrideRef = useRef(override);
  useEffect(() => {
    overrideRef.current = override;
  }, [override]);

  const setOverride = useCallback(
    (next: PersonalThemeOverride | null) => {
      // Re-picking the current choice is not an edit; see useRecentEntities.
      if (JSON.stringify(next) === JSON.stringify(overrideRef.current)) {
        return;
      }
      overrideRef.current = next;
      markLocalWorkspaceWrite(campaignId, "theme");
      storeOverride(campaignId, next);
      setOverrideState(next);
    },
    [campaignId],
  );

  // A personal override picked in another tab of this campaign.
  useCrossTabStorage(
    storageKey(campaignId),
    useCallback(() => setOverrideState(loadOverride(campaignId)), [campaignId]),
  );

  const effectivePresetKey = resolveThemePresetKey(
    [
      override?.presetKey,
      themeLoaded ? campaignTheme?.presetKey : cachedPreset,
    ],
    systemId,
  );

  // Cached only once both answers are in: before the campaign's system is
  // known nothing is filtered, and caching that could replay another
  // system's theme on the next load.
  useEffect(() => {
    if (themeLoaded && systemId !== undefined && campaignId) {
      storeLastPreset(campaignId, effectivePresetKey);
    }
  }, [campaignId, effectivePresetKey, systemId, themeLoaded]);

  const backgroundImageUrl = override?.hideCampaignBackground
    ? null
    : (campaignTheme?.backgroundImage?.url ?? null);

  // A layout effect so the first paint already wears the (cached) preset.
  useLayoutEffect(() => {
    document.documentElement.dataset.preset = effectivePresetKey;
    // A no-op for a built-in preset key — only lazily loads/injects
    // anything when effectivePresetKey names a plugin-contributed theme.
    void applyPluginTheme(effectivePresetKey);
    // A stylesheet chunk that failed to load (a dropped connection) leaves
    // nothing applied, and this effect only re-runs on a key change — so
    // retry when the network or the tab comes back. A no-op once applied.
    const retry = () => {
      if (document.visibilityState !== "hidden") {
        void applyPluginTheme(effectivePresetKey);
      }
    };
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", retry);
    return () => {
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", retry);
      delete document.documentElement.dataset.preset;
      teardownPluginTheme();
    };
  }, [effectivePresetKey]);

  // Campaign-wide by design — no personal override, unlike presetKey: a
  // timer everyone is watching should sound the same for everyone. See
  // resolveTimerSoundKey for the fallbacks (another system's pack, a removed
  // plugin's pack). No teardown: the style is desktop-global and the next
  // campaign's hook overwrites it.
  const effectiveTimerSoundKey = resolveTimerSoundKey(
    campaignTheme?.timerSoundKey,
    systemId,
  );

  useEffect(() => {
    setTimerSoundStyle(effectiveTimerSoundKey);
  }, [effectiveTimerSoundKey]);

  useEffect(() => {
    const root = document.documentElement;
    // Tested after resolveUploadUrl, not before: that function returns "" for a
    // stored URL that isn't an uploads path (see lib/apiOrigin.ts), and
    // `url("")` is not a way to say "no background" — it would be written into
    // the custom property for the whole desktop. No background image at all is
    // the right rendering for a URL we refuse to load.
    const resolved = backgroundImageUrl
      ? resolveUploadUrl(backgroundImageUrl)
      : "";
    if (resolved) {
      root.style.setProperty("--desktop-bg-image", cssUrl(resolved));
    } else {
      root.style.removeProperty("--desktop-bg-image");
    }
    return () => {
      root.style.removeProperty("--desktop-bg-image");
    };
  }, [backgroundImageUrl]);

  return {
    campaignTheme,
    override,
    setOverride,
    hydrateFromServer,
    effectivePresetKey,
  };
}
