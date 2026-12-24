import { useEffect } from "react";

import { useLatestDiceRoll } from "../hooks/useLatestDiceRoll";
import { playDiceRollHaptic } from "../lib/diceRollHaptics";
import { playDiceRollSound } from "../lib/diceRollSound";
import { describeRoll } from "../lib/pluginUI";

export interface DiceRollFeedbackListenerProps {
  campaignId: string;
  // The campaign's declared system — narrows describeRoll so a
  // mismatched-system entity's roll gets the neutral haptic pulse instead of
  // a foreign plugin's pass/fail read. An explicit prop (this component is
  // mounted once at the top of CampaignDesktopPage, outside any window that
  // already reads useCampaignContext) rather than the hook, since this is
  // unit-tested standalone without a CampaignContext.Provider.
  systemId?: string | null;
}

// Fires the non-visual feedback for every roll made anywhere in the
// campaign, including the roller's own: the dice-roll sound, and — where
// the device has a vibration motor — a short haptic pulse shaped by the
// roll's outcome. Both are the same event rendered through whichever
// channel the device has, which is why they share one listener rather than
// each mounting its own subscription; the visual counterpart is
// MobileStatusBar's heads-up banner, which reads the same outcome.
//
// (Called DiceRollSoundListener until the haptic joined the sound here.)
//
// Before that, this lived inside DiceRollsWindow
// itself, so a roll only made a sound if that window happened to be open —
// a roll made from e.g. a character sheet's Skills tab (KAN-195) played
// nothing unless the Dice Rolls window was ALSO open. Mounted once per
// campaign in CampaignDesktopPage, alongside ForceOpenEntityListener/
// SoundboardWidget — same "always active regardless of which window
// currently has focus" placement, for the same reason: every campaign
// member should hear it, not just whoever's looking at the log.
//
// The dice feed (DiceRollsWindow, the mobile drawer) subscribes to the same
// document for its own pagination/merge. That costs nothing extra: urql keys
// one result source per operation, so all the campaign's readers of this
// subscription share one stream — see useLatestDiceRoll.
export function DiceRollFeedbackListener({
  campaignId,
  systemId,
}: DiceRollFeedbackListenerProps) {
  const roll = useLatestDiceRoll(campaignId);

  // roll is a fresh object per genuine subscription push (urql's
  // useSubscription semantics, see ForceOpenEntityListener's identical
  // note) — only a real new roll should replay the feedback, not an
  // unrelated re-render.
  useEffect(() => {
    if (!roll) {
      return;
    }
    playDiceRollSound();
    // Classified here rather than read off a render-derived value: this
    // effect runs for the roll that just arrived, and any state derived
    // from it during render is a roll behind. Null whenever no plugin
    // extension recognizes the entity type as a pass/fail check, which
    // playDiceRollHaptic renders as its neutral pulse — the same fallback
    // MobileStatusBar's banner makes visually.
    playDiceRollHaptic(
      describeRoll(roll, systemId)?.description.tier ?? undefined,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roll]);

  return null;
}
