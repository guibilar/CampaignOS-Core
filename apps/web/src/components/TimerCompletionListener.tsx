import { useEffect, useRef } from "react";

import { useCampaignTimers } from "../hooks/useCampaignTimers";
import { isExpired } from "../lib/campaignTimers";
import {
  playTimerCompleteSound,
  primeTimerCompleteAudio,
} from "../lib/timerSound";

export interface TimerCompletionListenerProps {
  campaignId: string;
}

// Plays the time's-up chime the moment a running countdown crosses zero.
//
// Detection has to happen client-side: the server deliberately has no
// EXPIRED state and never emits an event at expiry — a countdown reaching
// zero is derived from `durationSeconds` and elapsed time, and the reading
// just goes negative while the timer stays RUNNING (see CampaignTimer's
// state comment). So this watches the same 250ms tick every timer surface
// renders from and fires on the false→true edge of `isExpired` per timer.
//
// Mounted once per campaign in CampaignDesktopPage, alongside
// DiceRollFeedbackListener and for the same reason: a countdown the whole
// table is watching must ring even when the Timers window is closed or
// minimized. useCampaignTimers is shared — urql dedupes the query and
// subscription with the tray's copy, so this adds no network cost.
//
// The chime's element must have been unlocked from a real click first
// (browsers block audio started outside a user gesture — Safari per
// element). The timer control buttons in TimersWindow unlock it, but they
// are writer-only, so this also primes it from the viewer's own first click
// or key press anywhere on the page — the only gesture a Player or Observer
// ever makes. primeTimerCompleteAudio is a no-op once the active style is
// unlocked, and unlocks again after a style switch, so every gesture can
// call it.
export function TimerCompletionListener({
  campaignId,
}: TimerCompletionListenerProps) {
  const { timers, serverNowMs, anchored } = useCampaignTimers(campaignId);

  // Last observed expired-ness per timer id. `undefined` (never observed)
  // is deliberately distinct from `false`: a timer that is ALREADY past
  // zero on first observation — page loaded mid-overrun — records its
  // state silently instead of greeting the user with a chime for something
  // that happened before they arrived.
  const lastExpiredRef = useRef(new Map<string, boolean>());

  useEffect(() => {
    const prime = () => primeTimerCompleteAudio();
    // The events browsers accept as activation for audio: a touch
    // pointerdown is NOT one (Chrome wants pointerup/touchend, iOS Safari
    // touchend or click), which is why priming on pointerdown alone never
    // unlocked the chime in the mobile shell. Capture phase: a control that
    // stops propagation still counts as the viewer's gesture.
    const events = ["click", "pointerup", "touchend", "keydown"] as const;
    for (const type of events) {
      window.addEventListener(type, prime, true);
    }
    return () => {
      for (const type of events) {
        window.removeEventListener(type, prime, true);
      }
    };
  }, []);

  useEffect(() => {
    // Nothing is observed until the clock is corrected against the server —
    // see useCampaignTimers' `anchored`. A slow device's first, local
    // reading of an overrun timer was "not expired", and the corrected one
    // chimed for something that happened before the page loaded.
    if (!anchored) {
      return;
    }
    const last = lastExpiredRef.current;
    const seen = new Set<string>();
    let crossedZero = false;

    for (const timer of timers) {
      seen.add(timer.id);
      const expired = isExpired(timer, serverNowMs);

      // Only a moving clock can newly run out, hence the RUNNING guard: a
      // PAUSED timer whose duration was edited below its elapsed is past zero
      // without ever having ticked there. The state is recorded whether or
      // not the timer runs, so starting a clock that already stands past zero
      // is not a second crossing.
      if (
        timer.state === "RUNNING" &&
        last.get(timer.id) === false &&
        expired
      ) {
        crossedZero = true;
      }
      last.set(timer.id, expired);
    }

    // Reset/restart flips `expired` back to false above, which re-arms the
    // edge for the next run — no explicit re-arm needed. Deleted (or
    // hidden-from-this-viewer) timers just need their entry dropped.
    for (const id of [...last.keys()]) {
      if (!seen.has(id)) {
        last.delete(id);
      }
    }

    if (crossedZero) {
      // One chime even when several timers cross zero in the same tick —
      // overlapping restarts of one HTMLAudioElement would sound like a
      // glitch, not two alerts.
      playTimerCompleteSound();
    }
  }, [timers, serverNowMs, anchored]);

  return null;
}
