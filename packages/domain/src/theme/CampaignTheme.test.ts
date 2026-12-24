import { describe, expect, it } from "vitest";
import { CampaignTheme } from "./CampaignTheme";
import { DEFAULT_THEME_PRESET_KEY } from "./ThemePresetKeys";
import {
  DEFAULT_TIMER_SOUND_KEY,
  isKnownTimerSoundKey,
} from "./TimerSoundKeys";

describe("CampaignTheme", () => {
  it("creates with the default preset when none is given", () => {
    const theme = CampaignTheme.create({ campaignId: "campaign-1" });
    expect(theme.PresetKey).toBe(DEFAULT_THEME_PRESET_KEY);
  });

  it("accepts a plugin-contributed preset key at creation", () => {
    const theme = CampaignTheme.create({
      campaignId: "campaign-1",
      presetKey: "lantern-dusk",
    });
    expect(theme.PresetKey).toBe("lantern-dusk");
  });

  it("accepts changing to a well-formed preset key", () => {
    const theme = CampaignTheme.create({ campaignId: "campaign-1" });
    theme.changePreset("lantern-night");
    expect(theme.PresetKey).toBe("lantern-night");
  });

  it("rejects a malformed preset key at creation", () => {
    expect(() =>
      CampaignTheme.create({
        campaignId: "campaign-1",
        presetKey: "Lantern Dusk",
      }),
    ).toThrow("kebab-case");
  });

  it("rejects a malformed preset key on change", () => {
    const theme = CampaignTheme.create({ campaignId: "campaign-1" });
    expect(() => theme.changePreset("_bad_key")).toThrow("kebab-case");
  });

  it("creates with the default timer sound key", () => {
    const theme = CampaignTheme.create({ campaignId: "campaign-1" });
    expect(theme.TimerSoundKey).toBe(DEFAULT_TIMER_SOUND_KEY);
  });

  it("accepts changing to a well-formed timer sound key, bumping updatedAt", () => {
    const theme = CampaignTheme.create({ campaignId: "campaign-1" });
    const before = theme.UpdatedAt;
    theme.changeTimerSoundKey("lantern-bell");
    expect(theme.TimerSoundKey).toBe("lantern-bell");
    expect(theme.UpdatedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
  });

  it("rejects a malformed timer sound key on change", () => {
    const theme = CampaignTheme.create({ campaignId: "campaign-1" });
    expect(() => theme.changeTimerSoundKey("Not Kebab")).toThrow("kebab-case");
  });

  it("knows its built-in timer sound keys and nothing more", () => {
    expect(isKnownTimerSoundKey("default")).toBe(true);
    expect(isKnownTimerSoundKey("wood")).toBe(true);
    expect(isKnownTimerSoundKey("chime")).toBe(true);
    expect(isKnownTimerSoundKey("lantern-bell")).toBe(false);
  });
});
