// Generates the dice and session sounds in public/sounds/. The output is
// committed, so a build does not run this.
// Run with: node scripts/generateEffectSounds.mjs
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  concat,
  note,
  silence,
  wood,
  writeWav,
} from "../../../scripts/wavSynth.mjs";

const dir = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "public",
  "sounds",
);

const SOUNDS = {
  // Taps that come faster and softer, like dice that settle.
  "dice-roll": () =>
    concat(
      ...[
        [520, 0.07, 0.5],
        [430, 0.06, 0.45],
        [610, 0.05, 0.4],
        [480, 0.05, 0.35],
        [560, 0.04, 0.28],
        [450, 0.12, 0.22],
      ].flatMap(([freq, seconds, gain]) => [
        wood(freq, seconds, { gain }),
        silence(0.02),
      ]),
    ),
  "session-start": () => concat(note(440, 0.1), note(659.25, 0.16)),
  "session-pause": () => note(440, 0.2, { gain: 0.4 }),
  "session-finalize": () =>
    concat(note(659.25, 0.12), note(523.25, 0.12), note(440, 0.24)),
};

for (const [name, produce] of Object.entries(SOUNDS)) {
  writeWav(join(dir, `${name}.wav`), produce());
}
