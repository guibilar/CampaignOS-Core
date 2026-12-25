import { EntityFieldValue } from "../entity/EntityFieldSchema";
import type { RollDiceInput, RollDiceResult } from "../dice";

// The dice-roll request/result shapes moved to ../dice (CombatExtension on
// the eager `Plugin` root export needs them too, and that export must stay
// server-safe). Re-exported here so every existing `@campaignos/plugin-sdk/ui`
// import keeps working unchanged.
export type {
  DiceRollGroupSpec,
  DiceRollGroupOutcome,
  RollDiceInput,
  RollDiceResult,
} from "../dice";

// The prop contract apps/web passes to any component a plugin registers
// against PluginUISlot.CHARACTER_SHEET. Lives here (not per-plugin) so a
// plugin's ./ui component and apps/web's slot renderer agree on the shape
// without a circular workspace dependency between them. Kept React-free
// like the rest of this package — TProps in PluginUIRegistration is generic,
// this is just the concrete shape CHARACTER_SHEET consumers use.
export interface CharacterSheetSlotProps {
  entityId: string;
  entityType: string;
  campaignId: string;
  extensionValues: Record<string, EntityFieldValue>;
  // The sheet as the server holds it. Differs from `extensionValues` only
  // while the viewer's own change awaits approval: `extensionValues` is then
  // the proposal, so that they can go on editing it. A roll is checked against
  // the saved sheet, so roll from these values. Omitted = the same.
  savedExtensionValues?: Record<string, EntityFieldValue>;
  // True when the viewer may edit this sheet — campaign writer roles and,
  // for a Player Character, its owning player. Named for the historical
  // writer-only case; a plugin should read it strictly as "may edit".
  isWriter: boolean;
  onSave: (values: Record<string, EntityFieldValue>) => Promise<void>;
  // Saves only the keys in `patch`; the host merges them into the entity's
  // CURRENT values rather than replacing the sheet with a map captured when
  // the user started editing. Optional for compatibility — a sheet that keeps
  // a long-lived draft should prefer it when present, because a full-map
  // `onSave` reverts anything written to the entity in the meantime (damage
  // the Combat window applied while the sheet had unsaved edits).
  onSavePatch?: (patch: Record<string, EntityFieldValue>) => Promise<void>;
  // Rolls dice through the SAME server-side dice engine/log every other
  // roll in the app goes through (apps/web implements this via the
  // `rollDice` mutation) — a plugin never rolls its own random numbers for
  // anything that should show up in the campaign's dice-roll feed. Resolves
  // once the roll is persisted; the returned results are already public in
  // the log by the time this promise settles.
  onRollDice: (input: RollDiceInput) => Promise<RollDiceResult>;
  // Reports whether the sheet currently has local edits not yet passed to
  // `onSave` — optional so a plugin that doesn't track its own draft/dirty
  // state isn't forced to implement it. The host uses this to surface a
  // window-chrome-level Save affordance (so saving doesn't require
  // scrolling to find the sheet's own Save button) and to warn before the
  // window is closed with changes pending. A plugin that reports `true`
  // here MUST call this again with `false` once saved, and again with
  // `false` on unmount (its own state — and any unsaved edit in it — is
  // gone at that point either way).
  onDirtyChange?: (isDirty: boolean) => void;
  // Lets the host trigger this sheet's own save routine from OUTSIDE the
  // component (the window-chrome Save action above) without needing an
  // imperative ref/forwardRef through a lazily-loaded component. A plugin
  // that implements this registers its current save function on mount/
  // whenever it changes, and unregisters (calls with `null`) on unmount.
  onRegisterSave?: (save: (() => Promise<void>) | null) => void;
}
