// The one place the combat-mode picker's copy lives — CreateCampaignDialog,
// CreateScenarioDialog and ManageCampaignModal all render the same pair of
// options, and three hand-copied blocks had already drifted into Lanternfall
// vocabulary ("Storyteller") in a system-agnostic dialog.
export const COMBAT_MODE_OPTIONS = [
  {
    value: "AUTOMATED",
    label: "Automated — the app rolls attacks, damage, and reactions",
  },
  {
    value: "MANUAL",
    label:
      "Manual — the Storyteller resolves outcomes; the app just tracks turns",
  },
] as const;
