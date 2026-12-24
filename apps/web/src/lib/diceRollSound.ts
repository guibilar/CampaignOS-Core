import { createSoundEffect } from "./soundEffect";

const diceRoll = createSoundEffect("/sounds/dice-roll.wav", "Dice-roll sound");

// Needs an explicit unlock because it fires for everyone's rolls, arriving
// async off a subscription rather than from the listener's own click. The
// Roll button calls this on the way past.
export function unlockDiceRollAudio(): void {
  diceRoll.unlock();
}

export function playDiceRollSound(): void {
  diceRoll.play();
}
