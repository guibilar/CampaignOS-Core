/**
 * Client-side mirrors of what the API enforces for audio uploads, so a file
 * that will certainly be refused is refused here instead of after a 15MB
 * round trip. The server remains the authority — see LocalAudioStore.
 *
 * Same arrangement, and the same reasoning, as lib/imageUploads.ts.
 */
export const MAX_AUDIO_UPLOAD_BYTES = 15 * 1024 * 1024;

// The extensions are there for the types browsers spell their own way: Chromium
// calls an .m4a "audio/x-m4a", and some call a .wav "audio/x-wav".
export const ACCEPTED_AUDIO_TYPES =
  "audio/mpeg,audio/mp4,audio/ogg,audio/wav,audio/webm,.mp3,.m4a,.ogg,.wav";

export const OVERSIZE_AUDIO_MESSAGE =
  "That file is larger than 15MB. Try a shorter loop, or a lower bitrate.";

/**
 * The two library caps, refused here rather than after the bytes have gone up
 * the wire. Mirrors of AudioTrackService's MAX_TRACKS_PER_CAMPAIGN and
 * MAX_LIBRARY_BYTES — but the numbers themselves are not repeated here,
 * because the server sends its own through `campaignAudioLibraryUsage`. Only
 * the wording is local.
 */
export const FULL_LIBRARY_COUNT_MESSAGE =
  "This campaign has the maximum number of tracks. Delete one to upload another.";

export const FULL_LIBRARY_BYTES_MESSAGE =
  "That file would put this campaign's library over its size limit. Delete a track to free up space.";

/**
 * How long a file plays, read from the browser's own decoder.
 *
 * The server deliberately does not do this: decoding a container on the API
 * to learn a number used only for loop arithmetic and a progress bar would
 * mean a new dependency for very little. The value is therefore a claim, and
 * the domain bounds it — see MAX_AUDIO_TRACK_DURATION_SECONDS.
 *
 * Rejects rather than guessing when the file cannot be decoded, so a
 * non-audio file picked by mistake fails here with a clear message instead of
 * being uploaded and refused by the byte sniffer.
 */
export function readAudioDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();

    const cleanup = () => URL.revokeObjectURL(url);

    audio.addEventListener("loadedmetadata", () => {
      cleanup();

      // A stream with no known length reports Infinity; there is nothing
      // useful to send, and the domain would reject it anyway.
      if (!Number.isFinite(audio.duration) || audio.duration <= 0) {
        reject(new Error("Unknown audio duration"));
        return;
      }

      resolve(audio.duration);
    });

    audio.addEventListener("error", () => {
      cleanup();
      reject(new Error("Could not decode audio"));
    });

    audio.preload = "metadata";
    audio.src = url;
  });
}
