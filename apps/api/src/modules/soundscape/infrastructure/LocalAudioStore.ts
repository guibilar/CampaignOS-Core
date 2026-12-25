import { mkdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join, normalize, resolve, sep } from "node:path";
import { ValidationError } from "@campaignos/domain";
import { UPLOADS_DIR } from "../../../config/env";
import type { UploadableFile } from "../../entities/infrastructure/LocalImageStore";

/**
 * Other names browsers and systems report for the same containers. Only the
 * spelling is forgiven: the bytes still have to match the type it stands for.
 */
const TYPE_ALIASES = new Map([
  ["audio/x-m4a", "audio/mp4"],
  ["audio/m4a", "audio/mp4"],
  ["audio/mp3", "audio/mpeg"],
  ["audio/x-wav", "audio/wav"],
  ["audio/wave", "audio/wav"],
  ["audio/vnd.wave", "audio/wav"],
]);

const EXTENSION_BY_TYPE: Record<string, string> = {
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/webm": "weba",
};

/**
 * Three times LocalImageStore's 5MB. A portrait is a thumbnail; a scene's
 * ambience loop is minutes of audio, and 5MB buys about five of them at
 * 128kbps.
 *
 * It is still a real limit, and a deliberate one: the transport cap in
 * graphql/server.ts has to sit above whatever this is, and every byte here
 * lands on a docker volume nothing prunes. Long ambience is better served by
 * a short seamless loop than by a bigger number here.
 */
export const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

function startsWith(
  bytes: Uint8Array,
  signature: number[],
  offset = 0,
): boolean {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

/**
 * An MP3 frame header, for files with no ID3 tag in front of them.
 *
 * The 11-bit frame sync (0xFF then the top three bits of the next byte) is on
 * its own a two-byte pattern that arbitrary binary hits by accident, so the
 * reserved encodings either side of it are checked too: version bits 0b01 and
 * layer bits 0b00 are both defined as reserved by the spec and never appear in
 * a real frame. That takes the accidental-match space from 1-in-2048 to
 * something small enough to be worth calling a signature.
 */
function isMpegFrameHeader(bytes: Uint8Array): boolean {
  if (bytes[0] !== 0xff || (bytes[1] & 0xe0) !== 0xe0) {
    return false;
  }

  const version = (bytes[1] >> 3) & 0x03;
  const layer = (bytes[1] >> 1) & 0x03;

  return version !== 0x01 && layer !== 0x00;
}

/**
 * The ISO-BMFF brands we treat as audio. `ftyp` alone says "this is an MP4
 * container", which a video file satisfies just as well — see the honesty
 * note on detectAudioType.
 */
const AUDIO_MP4_BRANDS = ["M4A ", "M4B ", "mp42", "mp41", "isom", "iso2"];

/**
 * Identifies audio by its contents, never by its file extension or by the
 * Content-Type the uploader claimed.
 *
 * Same role as the image path's `image-size` call: the declared type decides
 * the extension the file is stored under, which decides the Content-Type it is
 * later *served* with, so the two must be reconciled against the actual bytes
 * or an uploader gets to choose how their file is interpreted by every other
 * member's browser. `image-size` throws on audio, so this exists rather than
 * reusing it.
 *
 * Worth being precise about what this does and does not establish. For MP3,
 * OGG and WAV, matching means the file really is that audio format. For
 * `audio/mp4` and `audio/webm` it means only that the file is an ISO-BMFF or
 * Matroska *container* — both of which carry video just as happily. A muxed
 * video file could therefore pass as audio/mp4.
 *
 * That is an accepted limit, not an oversight: the consequence is a track that
 * plays its audio stream and never renders a picture, which is what the
 * soundboard does with every channel anyway. What matters is the property this
 * shares with the image path — an HTML, SVG or script payload matches none of
 * these signatures and so never reaches disk.
 */
export function detectAudioType(bytes: Uint8Array): string | null {
  // ID3v2-tagged MP3. The tag sits in front of the first frame, so the frame
  // sync below is not reachable without skipping a variable-length header.
  if (startsWith(bytes, [0x49, 0x44, 0x33])) {
    return "audio/mpeg";
  }

  if (startsWith(bytes, [0x4f, 0x67, 0x67, 0x53])) {
    return "audio/ogg";
  }

  // WAV is a RIFF container: "RIFF", a 4-byte length, then "WAVE". The length
  // in between has to be skipped rather than matched — same shape as WEBP.
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x41, 0x56, 0x45], 8)
  ) {
    return "audio/wav";
  }

  // ISO-BMFF: a 4-byte box length, then "ftyp", then the major brand.
  if (startsWith(bytes, [0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = String.fromCharCode(...bytes.slice(8, 12));

    return AUDIO_MP4_BRANDS.includes(brand) ? "audio/mp4" : null;
  }

  // Matroska/WebM EBML header.
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
    return "audio/webm";
  }

  return isMpegFrameHeader(bytes) ? "audio/mpeg" : null;
}

/**
 * What actually landed on disk.
 *
 * `sizeBytes` is the measured length, not `file.size`. The two agree for a
 * multipart upload — graphql-yoga derives that from the parsed body — but the
 * store is the only thing here that has counted, and the quota is charged
 * against this rather than against a number the caller supplied.
 */
export interface SavedAudioFile {
  url: string;
  sizeBytes: number;
  /** The type the bytes are, not the name the browser gave it. */
  mimeType: string;
}

/**
 * Writes uploaded audio into a campaign's own uploads directory.
 *
 * Keyed on campaignId rather than on the track's own id because the row does
 * not exist yet when the bytes are written, and because uploadsStaticHandler
 * resolves access from the first path segment — a campaign id there resolves
 * to a membership check directly, with no extra lookup per request.
 */
export class LocalAudioStore {
  async save(
    campaignId: string,
    file: UploadableFile,
  ): Promise<SavedAudioFile> {
    const type = TYPE_ALIASES.get(file.type) ?? file.type;
    const ext = EXTENSION_BY_TYPE[type];

    if (!ext) {
      throw new ValidationError(
        "Invalid file type. Only MP3, M4A, OGG, WAV, and WEBM audio are allowed.",
      );
    }

    if (file.name.length > 255) {
      throw new ValidationError(
        "File name is too long. Maximum length is 255 characters.",
      );
    }

    // Before arrayBuffer(), not after: reading first would materialize the
    // whole upload in the heap and only then decide it was too big, which
    // turns one request into an out-of-memory kill. Same reasoning as
    // LocalImageStore, and it matters more here — the cap is three times
    // larger.
    if (file.size > MAX_AUDIO_BYTES) {
      throw new ValidationError("File size exceeds the maximum limit of 15MB.");
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    const sniffed = detectAudioType(new Uint8Array(buffer));

    if (sniffed !== type) {
      throw new ValidationError(
        "File contents do not match the declared audio type.",
      );
    }

    // Re-checked against the real length, since `size` is also only a claim
    // for any caller constructing an UploadableFile by hand.
    if (buffer.byteLength > MAX_AUDIO_BYTES) {
      throw new ValidationError("File size exceeds the maximum limit of 15MB.");
    }

    const filename = `${crypto.randomUUID()}.${ext}`;
    const diskPath = join(UPLOADS_DIR, campaignId, filename);

    await mkdir(dirname(diskPath), { recursive: true });
    await writeFile(diskPath, buffer);

    return {
      url: `/uploads/${campaignId}/${filename}`,
      sizeBytes: buffer.byteLength,
      mimeType: type,
    };
  }

  /** Removes a previously saved file given the url returned by save(). */
  async delete(url: string): Promise<void> {
    const relative = url.replace(/^\/uploads\//, "");
    const root = resolve(UPLOADS_DIR);
    const diskPath = normalize(join(root, relative));

    if (diskPath !== root && !diskPath.startsWith(root + sep)) {
      return;
    }

    try {
      await unlink(diskPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
  }
}
