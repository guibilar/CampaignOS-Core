import type { CampaignSoundscapeQuery } from "../gql/graphql";

/**
 * The mix as the client sees it. Taken off the query rather than declared by
 * hand so it cannot drift from the schema — every soundscape operation
 * selects the same fields, so any of them would do as the source.
 */
export type SoundscapeView = NonNullable<
  CampaignSoundscapeQuery["campaignSoundscape"]
>;
export type SoundscapeChannelView = SoundscapeView["channels"][number];

/**
 * Live playhead for a channel at `serverNowMs`.
 *
 * Mirrors `SoundscapeChannel.positionSecondsAt` in `packages/domain` exactly.
 * The server never sends a live position, only the pieces to compute one, so
 * this derivation has to exist on both sides — keep the two in step. Same
 * arrangement as `elapsedSecondsAt` for timers.
 */
export function positionSecondsAt(
  channel: SoundscapeChannelView,
  serverNowMs: number,
): number {
  const raw = rawPositionSecondsAt(channel, serverNowMs);
  const duration = channel.durationSeconds;

  if (duration === null || duration === undefined) {
    return raw;
  }

  return channel.loop ? raw % duration : Math.min(raw, duration);
}

function rawPositionSecondsAt(
  channel: SoundscapeChannelView,
  serverNowMs: number,
): number {
  if (channel.state !== "PLAYING" || !channel.startedAt) {
    return channel.offsetSeconds;
  }

  const startedAtMs = Date.parse(channel.startedAt);

  if (Number.isNaN(startedAtMs)) {
    return channel.offsetSeconds;
  }

  // Clamped, exactly as the domain clamps it: a client whose corrected clock
  // still lands before the anchor must not run the playhead backwards past
  // what was already banked.
  return (
    channel.offsetSeconds + Math.max(0, (serverNowMs - startedAtMs) / 1000)
  );
}

/**
 * Whether a non-looping channel has already run past its end.
 *
 * Mirrors `SoundscapeChannel.hasEndedAt` in `packages/domain` exactly, and
 * exists for the same reason `positionSecondsAt` does: nothing ticks, so there
 * is no ENDED state and no moment at which a server could write one. A
 * finished one-shot stays `state: "PLAYING"` in the database forever.
 *
 * The mixer needs this specifically because an HTMLAudioElement that reached
 * its end reports `paused === true`, and `play()` on an ended element seeks
 * back to the start before playing — so "resume anything the server calls
 * PLAYING that isn't sounding" silently replays every one-shot the table has
 * ever fired, on every reconcile.
 */
export function hasEndedAt(
  channel: SoundscapeChannelView,
  serverNowMs: number,
): boolean {
  const duration = channel.durationSeconds;

  if (channel.loop || duration === null || duration === undefined) {
    return false;
  }

  return rawPositionSecondsAt(channel, serverNowMs) >= duration;
}

/**
 * How far a listener's own playback may drift from the derived position
 * before it is worth correcting.
 *
 * Re-seeking on every event is audible — an HTMLAudioElement stutters when
 * currentTime is assigned — so a threshold is what makes the difference
 * between "in sync" and "clicking twice a second". Half a second is below
 * what a listener notices for ambience and well above normal decode jitter.
 */
export const DRIFT_TOLERANCE_SECONDS = 0.5;

/**
 * The volume a channel should actually sound at for one listener.
 *
 * Three independent numbers, multiplied: the Storyteller's mix level (shared,
 * from the server), this listener's trim for that channel, and their master.
 * Only the first is campaign state — the other two never leave the browser,
 * so turning the rain down for yourself does not turn it down for the table.
 */
export function effectiveVolume(
  mixVolume: number,
  trim: number,
  master: number,
): number {
  return clamp01(mixVolume) * clamp01(trim) * clamp01(master);
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.min(1, Math.max(0, value));
}

/**
 * m:ss for a playhead readout, h:mm:ss once it passes an hour.
 *
 * The hours segment is not decoration: an ambient bed is routinely an hour or
 * more, and without a rollover a track 1h 24m in reported "84:15" — a number
 * that reads as a minute count only if you already knew to divide it.
 */
export function formatPosition(seconds: number): string {
  const safe =
    Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor(safe / 60) % 60;
  const ss = String(safe % 60).padStart(2, "0");

  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${ss}`
    : `${minutes}:${ss}`;
}
