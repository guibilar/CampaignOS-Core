import {
  assertUploadedFileUrl,
  isUploadOwnedBy,
  ValidationError,
} from "../shared";
import { AudioTrackId } from "./AudioTrackId";

/**
 * What a browser `<audio>` element is asked to play, so the list is chosen for
 * playback support rather than for what a decoder library could parse.
 *
 * `audio/mpeg` (mp3) and `audio/mp4` (m4a/aac) play everywhere. `audio/wav` is
 * universal too but uncompressed, so it burns the size cap in about a minute —
 * allowed, since a short uncompressed sting is a legitimate use, but not the
 * format to reach for. `audio/ogg` and `audio/webm` are deliberately included
 * despite Safari: a table on Chrome or Firefox is the common case, and
 * refusing the upload outright is worse than a track one member cannot hear.
 */
export const VALID_AUDIO_MIME_TYPES = [
  "audio/mpeg",
  "audio/mp4",
  "audio/ogg",
  "audio/wav",
  "audio/webm",
] as const;

export const MAX_AUDIO_TRACK_NAME_LENGTH = 120;
export const MAX_AUDIO_TRACK_FILE_NAME_LENGTH = 255;

/**
 * Four hours. Not a product limit — nothing at a table needs a four-hour
 * single track — but a bound on a number the client supplies.
 *
 * Duration is read off the browser's own HTMLAudioElement after upload and
 * sent up with the mutation, because extracting it server-side would mean
 * decoding the container for a value used only for loop arithmetic and a
 * progress bar. That makes it a *claim*, and an unbounded claim would let a
 * caller park a channel's derived position arbitrarily far into the future.
 */
export const MAX_AUDIO_TRACK_DURATION_SECONDS = 4 * 60 * 60;

export interface CreateAudioTrackProps {
  campaignId: string;
  name: string;
  url: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number;
}

export interface RehydrateAudioTrackProps {
  id: AudioTrackId;
  campaignId: string;
  name: string;
  url: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * One uploaded audio file in a campaign's library.
 *
 * Deliberately inert: a track knows nothing about whether it is currently
 * playing, at what volume, or on which channel. That is `SoundscapeChannel`'s
 * business. Keeping the two apart is what lets the same rain loop sit under
 * three different scenes without three copies of the file, and lets the
 * library outlive any particular mix.
 */
export class AudioTrack {
  private constructor(
    private readonly idValue: AudioTrackId,
    private readonly campaignIdValue: string,
    private nameValue: string,
    private readonly urlValue: string,
    private readonly fileNameValue: string,
    private readonly mimeTypeValue: string,
    private readonly sizeBytesValue: number,
    private readonly durationSecondsValue: number,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {
    this.validateName(nameValue);
    this.validateUrl(urlValue, campaignIdValue);
    this.validateFileName(fileNameValue);
    this.validateMimeType(mimeTypeValue);
    this.validateSizeBytes(sizeBytesValue);
    this.validateDurationSeconds(durationSecondsValue);
  }

  static create(props: CreateAudioTrackProps): AudioTrack {
    const now = new Date();

    return new AudioTrack(
      AudioTrackId.create(),
      props.campaignId,
      normalizeName(props.name),
      props.url,
      props.fileName,
      props.mimeType,
      props.sizeBytes,
      props.durationSeconds,
      now,
      now,
    );
  }

  static rehydrate(props: RehydrateAudioTrackProps): AudioTrack {
    return new AudioTrack(
      props.id,
      props.campaignId,
      props.name,
      props.url,
      props.fileName,
      props.mimeType,
      props.sizeBytes,
      props.durationSeconds,
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): AudioTrackId {
    return this.idValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  get Name(): string {
    return this.nameValue;
  }

  get Url(): string {
    return this.urlValue;
  }

  get FileName(): string {
    return this.fileNameValue;
  }

  get MimeType(): string {
    return this.mimeTypeValue;
  }

  get SizeBytes(): number {
    return this.sizeBytesValue;
  }

  get DurationSeconds(): number {
    return this.durationSecondsValue;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  /**
   * The display label only. The stored file, its url and its original
   * fileName are immutable — renaming is a library-organisation act ("Tavern —
   * busy" rather than `ambience_04_final_FINAL.mp3`), not a re-upload.
   */
  rename(name: string): void {
    const normalized = normalizeName(name);

    this.validateName(normalized);
    this.nameValue = normalized;
    this.updatedAtValue = new Date();
  }

  private validateName(name: string): void {
    if (!name.trim()) {
      throw new ValidationError("Audio track name cannot be empty.");
    }

    if (name.length > MAX_AUDIO_TRACK_NAME_LENGTH) {
      throw new ValidationError(
        `Audio track name cannot exceed ${MAX_AUDIO_TRACK_NAME_LENGTH} characters.`,
      );
    }
  }

  private validateUrl(url: string, campaignId: string): void {
    if (!url) {
      throw new ValidationError("Audio track URL cannot be empty.");
    }

    assertUploadedFileUrl(url, "Audio track", "audio");

    // Pinned to this campaign's own uploads directory, not merely to a
    // well-formed uploads path. Deleting a track unlinks the file its url
    // names, so a row whose url pointed into another campaign's directory
    // would make deleteTrack an arbitrary-delete primitive over the whole
    // volume — the same shape as the avatarUrl hole that added
    // isUploadOwnedBy.
    //
    // No GraphQL input accepts a url today (it is always LocalAudioStore's
    // return value), so this is not reachable from the API. It is here so the
    // invariant survives a caller that is not the API — an import, a clone, a
    // script — exactly the reasoning that put the avatar check in the service
    // rather than only in its resolver.
    if (!isUploadOwnedBy(url, campaignId)) {
      throw new ValidationError(
        "Audio track URL must be in its own campaign's uploads directory.",
      );
    }
  }

  private validateFileName(fileName: string): void {
    if (!fileName.trim()) {
      throw new ValidationError("Audio track file name cannot be empty.");
    }

    if (fileName.length > MAX_AUDIO_TRACK_FILE_NAME_LENGTH) {
      throw new ValidationError(
        `Audio track file name cannot exceed ${MAX_AUDIO_TRACK_FILE_NAME_LENGTH} characters.`,
      );
    }
  }

  private validateMimeType(mimeType: string): void {
    if (!VALID_AUDIO_MIME_TYPES.includes(mimeType as never)) {
      throw new ValidationError(
        "Invalid file type. Only MP3, M4A, OGG, WAV, and WEBM audio are allowed.",
      );
    }
  }

  private validateSizeBytes(sizeBytes: number): void {
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
      throw new ValidationError("Audio track size must be a positive number.");
    }
  }

  private validateDurationSeconds(durationSeconds: number): void {
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      throw new ValidationError(
        "Audio track duration must be a positive number.",
      );
    }

    if (durationSeconds > MAX_AUDIO_TRACK_DURATION_SECONDS) {
      throw new ValidationError(
        `Audio track duration cannot exceed ${MAX_AUDIO_TRACK_DURATION_SECONDS} seconds.`,
      );
    }
  }
}

function normalizeName(name: string): string {
  return name.trim();
}
