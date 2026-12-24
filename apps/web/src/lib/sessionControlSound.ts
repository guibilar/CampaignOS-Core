import { createSoundEffect } from "./soundEffect";

// No unlock calls anywhere below: every session control button is itself the
// click that triggers its own sound, so the gesture is its own permission —
// unlike a dice roll arriving off a subscription (see diceRollSound).
const start = createSoundEffect(
  "/sounds/session-start.wav",
  "Session-start sound",
);
const pause = createSoundEffect(
  "/sounds/session-pause.wav",
  "Session-pause sound",
);
const finalize = createSoundEffect(
  "/sounds/session-finalize.wav",
  "Session-finalize sound",
);

export function playSessionStartSound(): void {
  start.play();
}

export function playSessionPauseSound(): void {
  pause.play();
}

export function playSessionFinalizeSound(): void {
  finalize.play();
}
