// Generates the plugin's timer-sound pack. The output is committed, so a build
// does not run this. Run with: node scripts/generateTimerSounds.mjs
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  bell,
  concat,
  mix,
  silence,
  writeTimerSoundStyles,
} from "../../../scripts/wavSynth.mjs";

const label = "src/presentation/timerSounds/assets";
const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", label);

writeTimerSoundStyles(
  outDir,
  {
    "lantern-bell": {
      start: () => bell(587.33, 0.45, { gain: 0.45 }),
      pause: () => bell(440, 0.4, { gain: 0.35 }),
      reset: () => concat(bell(440, 0.2), silence(0.03), bell(392, 0.35)),
      complete: () =>
        mix(
          bell(587.33, 1.1, { gain: 0.55 }),
          concat(silence(0.5), bell(587.33, 1.2, { gain: 0.55 })),
        ),
    },
  },
  label,
);
