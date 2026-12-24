import { Palette } from "lucide-react";
import { OverflowMenu, OverflowMenuItem } from "@campaignos/ui";

import type { PersonalThemeOverride } from "../hooks/useCampaignTheme";
import { themePresetsForSystem } from "../lib/themePresets";
import styles from "./ThemePresetMenu.module.css";

export interface ThemePresetMenuProps {
  personalThemeOverride?: PersonalThemeOverride | null;
  onChange: (next: PersonalThemeOverride | null) => void;
  // The desktop taskbar sits at the bottom of the screen and the mobile
  // status bar at the top, so they open opposite ways. It's the only thing
  // that differed between the two copies this replaces.
  placement: "up" | "down";
  // The campaign's declared system — narrows the options to the built-ins
  // plus whatever plugin theme(s) belong to this campaign, same as
  // ThemeSettingsWindow's picker.
  systemId?: string | null;
}

// The personal colour-preset picker (KAN-142). Taskbar and MobileStatusBar
// each carried their own byte-for-byte copy of this, down to a duplicated
// .presetSwatch rule in both stylesheets.
export function ThemePresetMenu({
  personalThemeOverride,
  onChange,
  placement,
  systemId,
}: ThemePresetMenuProps) {
  const availablePresets = themePresetsForSystem(systemId);
  return (
    <OverflowMenu
      label="Color preset"
      placement={placement}
      icon={Palette}
      variant="plain"
    >
      {(close) => (
        <>
          <OverflowMenuItem
            // `selected` makes these role="menuitemradio" + aria-checked. The
            // copies this replaces marked the active preset with a
            // data-attribute, so it was visible but not announced.
            selected={!personalThemeOverride?.presetKey}
            onClick={() => {
              close();
              onChange(null);
            }}
          >
            Use campaign default
          </OverflowMenuItem>
          <hr />
          {availablePresets.map((preset) => (
            <OverflowMenuItem
              key={preset.key}
              selected={personalThemeOverride?.presetKey === preset.key}
              onClick={() => {
                close();
                onChange({ ...personalThemeOverride, presetKey: preset.key });
              }}
            >
              <span
                className={styles.presetSwatch}
                style={{ backgroundColor: preset.swatch }}
                aria-hidden="true"
              />
              {preset.label}
            </OverflowMenuItem>
          ))}
        </>
      )}
    </OverflowMenu>
  );
}
