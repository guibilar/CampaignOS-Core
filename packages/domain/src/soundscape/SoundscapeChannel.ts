import {
  assertUploadedFileUrl,
  isUploadOwnedBy,
  ValidationError,
} from "../shared";
import { SoundscapeChannelId } from "./SoundscapeChannelId";
import {
  isSoundscapeSource,
  isSoundscapeState,
  SoundscapeSource,
  SoundscapeState,
} from "./SoundscapeSource";

/**
 * How many channels one campaign may have sounding at once.
 *
 * A ceiling on concurrent HTMLAudioElements in every listener's browser, not
 * a creative limit: eight simultaneous layers is already more than a scene
 * needs, and each one is a decode pipeline on someone's laptop.
 */
export const MAX_SOUNDSCAPE_CHANNELS = 8;

export interface CreateSoundscapeChannelProps {
  campaignId: string;
  source: SoundscapeSource;
  trackId?: string | null;
  videoId?: string | null;
  label: string;
  trackUrl?: string | null;
  mixVolume?: number;
  loop?: boolean;
  durationSeconds?: number | null;
}

export interface RehydrateSoundscapeChannelProps {
  id: SoundscapeChannelId;
  campaignId: string;
  source: string;
  trackId: string | null;
  videoId: string | null;
  label: string;
  trackUrl: string | null;
  mixVolume: number;
  loop: boolean;
  state: string;
  offsetSeconds: number;
  startedAt: Date | null;
  durationSeconds: number | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * One layer of a campaign's soundscape: a track or a video's audio, at a
 * volume the Storyteller set, playing or paused for the whole table at once.
 *
 * **This aggregate never ticks**, exactly as CampaignTimer never ticks, and
 * for the same three reasons. It persists *when* playback started, not how
 * far in it is: `offsetSeconds` is what accumulated across previous runs and
 * `startedAt` is set only while PLAYING, so
 *
 * - nothing server-side has to run for a channel to keep playing;
 * - a channel that is playing emits no traffic at all, only its transitions do;
 * - a client that reloads or joins late reconstructs the same playhead as
 *   everyone else from a single read.
 *
 * That last point is the whole reason this is persisted where `mediaSync` was
 * ephemeral. Ambience runs for an hour; a player who refreshes mid-scene must
 * not drop into silence until the DM happens to touch a control.
 *
 * Every mutator takes `now` rather than calling `new Date()` itself, so the
 * service layer owns the clock and tests need no fake timers.
 *
 * Volume here is only the *mix* level — the Storyteller's balance between
 * layers. Each listener multiplies it by their own master and per-channel
 * trim locally, and those never reach the server: one player turning the rain
 * down must not turn it down for the table.
 */
export class SoundscapeChannel {
  private constructor(
    private readonly idValue: SoundscapeChannelId,
    private readonly campaignIdValue: string,
    private readonly sourceValue: SoundscapeSource,
    private readonly trackIdValue: string | null,
    private readonly videoIdValue: string | null,
    private labelValue: string,
    private readonly trackUrlValue: string | null,
    private mixVolumeValue: number,
    private loopValue: boolean,
    private stateValue: SoundscapeState,
    private offsetSecondsValue: number,
    private startedAtValue: Date | null,
    private readonly durationSecondsValue: number | null,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {
    validateSourceRef(sourceValue, trackIdValue, videoIdValue);
    validateTrackUrl(trackUrlValue, campaignIdValue);
    validateLabel(labelValue);
    validateMixVolume(mixVolumeValue);
    validateOffset(offsetSecondsValue);
    validateDuration(durationSecondsValue);
    validateRunState(stateValue, startedAtValue);
  }

  static create(props: CreateSoundscapeChannelProps): SoundscapeChannel {
    const now = new Date();

    return new SoundscapeChannel(
      SoundscapeChannelId.create(),
      props.campaignId,
      props.source,
      props.trackId ?? null,
      props.videoId ?? null,
      props.label.trim(),
      props.trackUrl ?? null,
      props.mixVolume ?? 1,
      props.loop ?? false,
      // A channel is added to the mix in order to be heard, so it starts
      // paused at zero and the caller plays it — rather than starting live and
      // needing an immediate correction if that was not what was wanted.
      "PAUSED",
      0,
      null,
      props.durationSeconds ?? null,
      now,
      now,
    );
  }

  static rehydrate(props: RehydrateSoundscapeChannelProps): SoundscapeChannel {
    if (!isSoundscapeSource(props.source)) {
      throw new ValidationError(`Unknown soundscape source: ${props.source}`);
    }

    if (!isSoundscapeState(props.state)) {
      throw new ValidationError(`Unknown soundscape state: ${props.state}`);
    }

    return new SoundscapeChannel(
      props.id,
      props.campaignId,
      props.source,
      props.trackId,
      props.videoId,
      props.label,
      props.trackUrl,
      props.mixVolume,
      props.loop,
      props.state,
      props.offsetSeconds,
      props.startedAt,
      props.durationSeconds,
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): SoundscapeChannelId {
    return this.idValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  get Source(): SoundscapeSource {
    return this.sourceValue;
  }

  get TrackId(): string | null {
    return this.trackIdValue;
  }

  get VideoId(): string | null {
    return this.videoIdValue;
  }

  get Label(): string {
    return this.labelValue;
  }

  /**
   * Where this channel's audio actually lives, copied from the track when the
   * channel was added.
   *
   * Denormalized for the same reason `label` is, plus one of its own: the
   * stored file is named with a random uuid, so the path cannot be rebuilt
   * from campaignId and trackId — a client would otherwise have to load the
   * whole library just to resolve a src. Null for a YouTube channel.
   */
  get TrackUrl(): string | null {
    return this.trackUrlValue;
  }

  get MixVolume(): number {
    return this.mixVolumeValue;
  }

  get Loop(): boolean {
    return this.loopValue;
  }

  get State(): SoundscapeState {
    return this.stateValue;
  }

  get IsPlaying(): boolean {
    return this.stateValue === "PLAYING";
  }

  /**
   * Banked position only — what accumulated before the current run. This is
   * NOT the live playhead; that is `positionSecondsAt`.
   */
  get OffsetSeconds(): number {
    return this.offsetSecondsValue;
  }

  get StartedAt(): Date | null {
    return this.startedAtValue;
  }

  get DurationSeconds(): number | null {
    return this.durationSecondsValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  /**
   * The live playhead, in seconds, at the instant given.
   *
   * A looping channel wraps rather than running off the end; a non-looping one
   * clamps at its duration, which is what "the track finished" looks like
   * without a state transition to record it — the same trick CampaignTimer
   * plays with expiry.
   *
   * A YOUTUBE channel usually has no duration (the server never learns it), in
   * which case the raw elapsed value is returned unwrapped and the player
   * itself owns what happens at the end.
   */
  positionSecondsAt(now: Date): number {
    const raw = this.rawPositionSecondsAt(now);
    const duration = this.durationSecondsValue;

    if (duration === null) {
      return raw;
    }

    if (this.loopValue) {
      return raw % duration;
    }

    return Math.min(raw, duration);
  }

  /**
   * Whether a non-looping channel has run past its end. Derived, never
   * stored: nothing ticks, so there is no moment at which a server could
   * write an ENDED state even if one existed.
   */
  hasEndedAt(now: Date): boolean {
    if (this.loopValue || this.durationSecondsValue === null) {
      return false;
    }

    return this.rawPositionSecondsAt(now) >= this.durationSecondsValue;
  }

  play(now: Date): void {
    // A non-looping channel that ran out is still PLAYING as stored (the end
    // is derived, never written), so "already playing" is only a no-op while
    // it is actually audible — otherwise replaying a finished sting took a
    // Pause and then a Play.
    if (this.stateValue === "PLAYING" && !this.hasEndedAt(now)) {
      return;
    }

    // A finished non-looping channel replays from the top rather than
    // starting at its own end, where it would be inaudible.
    if (this.hasEndedAt(now)) {
      this.offsetSecondsValue = 0;
    }

    this.stateValue = "PLAYING";
    this.startedAtValue = now;
    this.touch(now);
  }

  pause(now: Date): void {
    if (this.stateValue === "PAUSED") {
      return;
    }

    // Bank the wrapped position, not the raw one: a looping channel paused in
    // its third pass should resume where it sounds, not at 3x its length.
    this.offsetSecondsValue = this.positionSecondsAt(now);
    this.stateValue = "PAUSED";
    this.startedAtValue = null;
    this.touch(now);
  }

  /** Moves the playhead, leaving the channel playing or paused as it was. */
  seekTo(positionSeconds: number, now: Date): void {
    validateOffset(positionSeconds);

    if (
      this.durationSecondsValue !== null &&
      positionSeconds > this.durationSecondsValue
    ) {
      throw new ValidationError(
        "Cannot seek past the end of a soundscape channel.",
      );
    }

    this.offsetSecondsValue = positionSeconds;

    // Re-anchor a playing channel, otherwise the elapsed time since the old
    // startedAt would be added on top of the position just set.
    if (this.stateValue === "PLAYING") {
      this.startedAtValue = now;
    }

    this.touch(now);
  }

  setMixVolume(volume: number, now: Date): void {
    validateMixVolume(volume);
    this.mixVolumeValue = volume;
    this.touch(now);
  }

  setLoop(loop: boolean, now: Date): void {
    // A non-looping channel that has run out is still PLAYING as stored. Bank
    // its position as it stands and it would re-anchor at its end, and turning
    // Loop on would then wrap that to zero and restart the sting for the whole
    // table. Settle it paused at its end first, so it stays as silent as it
    // already sounds.
    if (this.hasEndedAt(now)) {
      this.offsetSecondsValue = this.durationSecondsValue ?? 0;
      this.stateValue = "PAUSED";
      this.startedAtValue = null;
    }

    // Bank the current position first: wrapping changes what
    // positionSecondsAt means, so leaving the anchor alone would make the
    // playhead jump the moment the flag flips.
    if (this.stateValue === "PLAYING") {
      this.offsetSecondsValue = this.positionSecondsAt(now);
      this.startedAtValue = now;
    }

    this.loopValue = loop;
    this.touch(now);
  }

  rename(label: string, now: Date): void {
    const normalized = label.trim();

    validateLabel(normalized);
    this.labelValue = normalized;
    this.touch(now);
  }

  private rawPositionSecondsAt(now: Date): number {
    if (this.stateValue !== "PLAYING" || this.startedAtValue === null) {
      return this.offsetSecondsValue;
    }

    const sinceStart = (now.getTime() - this.startedAtValue.getTime()) / 1000;

    // A `now` before startedAt means the caller's clock disagrees with the
    // one that anchored this run. Never run the playhead backwards past the
    // banked offset over it.
    return this.offsetSecondsValue + Math.max(0, sinceStart);
  }

  private touch(now: Date): void {
    this.updatedAtValue = now;
  }
}

export const MAX_SOUNDSCAPE_LABEL_LENGTH = 120;

function validateLabel(label: string): void {
  if (!label.trim()) {
    throw new ValidationError("Soundscape channel label cannot be empty.");
  }

  if (label.length > MAX_SOUNDSCAPE_LABEL_LENGTH) {
    throw new ValidationError(
      `Soundscape channel label cannot exceed ${MAX_SOUNDSCAPE_LABEL_LENGTH} characters.`,
    );
  }
}

/**
 * A YouTube video id: exactly 11 URL-safe base64-ish characters.
 *
 * The same rule apps/web's `parseYoutubeVideoId` applies to a pasted URL,
 * repeated here because the client is not the authority — the mutation takes
 * an `ID!` and any API caller can put whatever it likes in it. Unbounded, this
 * was the one field on the aggregate with no ceiling at all (`label` is capped
 * at 120, and the column is TEXT), so a manager could park megabytes in it and
 * have the whole mix re-broadcast to every member on every change.
 */
const YOUTUBE_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

/**
 * A channel points at exactly one thing, and at the one its source names.
 *
 * Both set would leave every reader free to pick, and the two could drift into
 * disagreeing about what is playing; neither set is a channel with nothing to
 * sound.
 */
function validateSourceRef(
  source: SoundscapeSource,
  trackId: string | null,
  videoId: string | null,
): void {
  if (source === "UPLOAD") {
    if (!trackId) {
      throw new ValidationError("An upload channel needs a track.");
    }

    if (videoId) {
      throw new ValidationError(
        "An upload channel cannot also carry a video id.",
      );
    }

    return;
  }

  if (!videoId) {
    throw new ValidationError("A YouTube channel needs a video id.");
  }

  if (!YOUTUBE_VIDEO_ID_PATTERN.test(videoId)) {
    throw new ValidationError("That is not a valid YouTube video id.");
  }

  if (trackId) {
    throw new ValidationError("A YouTube channel cannot also carry a track.");
  }
}

/**
 * Where this channel's audio is fetched from, if it has been recorded.
 *
 * Nullable rather than required for UPLOAD: the column was added after the
 * table, and a channel with no url is merely silent (the mixer skips it), so
 * refusing to rehydrate one would turn a cosmetic gap into an unreadable mix.
 *
 * What is NOT optional is the shape. This string becomes an `<audio src>` in
 * every member's browser, so it gets the same treatment AudioTrack.validateUrl
 * gives the library row it was copied from: a same-origin uploads path, and
 * one inside this campaign's own directory. The value only ever arrives as
 * `track.Url` today, which has already cleared both — this is here so the
 * invariant survives a caller that is not the API (an import, a clone, a
 * script), exactly the reasoning AudioTrack spells out.
 */
function validateTrackUrl(trackUrl: string | null, campaignId: string): void {
  // Nullish, not just null: this runs on the rehydrate path, where the column
  // is nullable and predates part of the table, so a row read back can have no
  // value of any shape here. An empty string is the same thing — no url —
  // rather than a url that fails the shape check below.
  if (!trackUrl) {
    return;
  }

  assertUploadedFileUrl(trackUrl, "Soundscape channel track", "audio");

  if (!isUploadOwnedBy(trackUrl, campaignId)) {
    throw new ValidationError(
      "A soundscape channel's track must be in its own campaign's uploads directory.",
    );
  }
}

function validateMixVolume(volume: number): void {
  if (!Number.isFinite(volume) || volume < 0 || volume > 1) {
    throw new ValidationError(
      "Soundscape channel volume must be between 0 and 1.",
    );
  }
}

function validateOffset(offsetSeconds: number): void {
  if (!Number.isFinite(offsetSeconds) || offsetSeconds < 0) {
    throw new ValidationError(
      "Soundscape channel position cannot be negative.",
    );
  }
}

function validateDuration(durationSeconds: number | null): void {
  if (durationSeconds === null) {
    return;
  }

  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new ValidationError(
      "Soundscape channel duration must be a positive number.",
    );
  }
}

// The same invariant CampaignTimer enforces, for the same reason: a PLAYING
// channel without a startedAt has no anchor to count from, and a paused one
// carrying a stale startedAt would resume from the wrong instant if anything
// ever read it.
function validateRunState(
  state: SoundscapeState,
  startedAt: Date | null,
): void {
  if (state === "PLAYING" && startedAt === null) {
    throw new ValidationError("A playing channel must have a start time.");
  }

  if (state !== "PLAYING" && startedAt !== null) {
    throw new ValidationError("A paused channel cannot have a start time.");
  }
}
