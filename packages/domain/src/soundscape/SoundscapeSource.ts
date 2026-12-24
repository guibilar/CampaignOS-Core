// Where a channel's audio comes from. Plain string unions validated here
// rather than Prisma enums, the same call TimerMode/CombatMode make — a third
// source then ships without a migration.
//
// UPLOAD plays an AudioTrack from the campaign's own library. YOUTUBE plays a
// video's audio through a hidden player; there is deliberately no video
// surface, and at most one YOUTUBE channel may exist per campaign (see
// SoundscapeChannel's header).
export const SOUNDSCAPE_SOURCES = ["UPLOAD", "YOUTUBE"] as const;

export type SoundscapeSource = (typeof SOUNDSCAPE_SOURCES)[number];

// A channel is either sounding or it is not. There is no STOPPED distinct
// from PAUSED: removing a channel from the mix is what "stop" means, and a
// third state would only add a way for two clients to disagree.
export const SOUNDSCAPE_STATES = ["PLAYING", "PAUSED"] as const;

export type SoundscapeState = (typeof SOUNDSCAPE_STATES)[number];

export function isSoundscapeSource(value: string): value is SoundscapeSource {
  return (SOUNDSCAPE_SOURCES as readonly string[]).includes(value);
}

export function isSoundscapeState(value: string): value is SoundscapeState {
  return (SOUNDSCAPE_STATES as readonly string[]).includes(value);
}
