import type { PluginTimerSoundAssets } from "@campaignos/plugin-sdk";

import completeUrl from "./lantern-bell/timer-complete.wav?url";
import pauseUrl from "./lantern-bell/timer-pause.wav?url";
import resetUrl from "./lantern-bell/timer-reset.wav?url";
import startUrl from "./lantern-bell/timer-start.wav?url";

// The audio half of this plugin's timer-sound pack (see .. for
// the eager metadata that names and describes it). Only apps/web imports
// this — never apps/api — the same split ./ui and ./theme-assets already
// have from the main export.
//
// The `?url` imports are what keep the WAVs inside this package: the host's
// bundler emits them and hands back a URL, so nothing has to be dropped into
// apps/web's public directory. They resolve to strings at module scope
// rather than promises, because the host's play path has to stay synchronous
// (the browser autoplay unlock binds to a specific HTMLAudioElement) — the
// bytes are still only fetched when a cue first plays.
export const LANTERN_TIMER_SOUND_ASSETS: PluginTimerSoundAssets[] = [
  {
    key: "lantern-bell",
    cues: {
      start: startUrl,
      pause: pauseUrl,
      reset: resetUrl,
      complete: completeUrl,
    },
  },
];
