import { mkdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join, normalize, resolve, sep } from "node:path";
import { imageSize } from "image-size";
import { ValidationError } from "@campaignos/domain";
import { UPLOADS_DIR } from "../../../config/env";
import { stripImageMetadata } from "./stripImageMetadata";

const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
};

/**
 * What image-size reports for each extension we accept. Its jpeg detector
 * answers "jpg", matching EXTENSION_BY_TYPE, but the pairing is spelled out
 * rather than assumed so a future entry can't silently fail open.
 */
const SNIFFED_TYPES_BY_EXTENSION: Record<string, string[]> = {
  jpg: ["jpg", "jpeg"],
  png: ["png"],
  gif: ["gif"],
  webp: ["webp"],
};

export const MAX_BYTES = 5 * 1024 * 1024;

/**
 * Pixel ceilings, separate from the byte cap because the two measure
 * different things. 5MB of PNG or GIF compresses astonishingly well: a header
 * claiming 60000×60000 fits easily, and every browser that draws it — each
 * member's tab, for an avatar or a note attachment — decodes it to gigabytes
 * of bitmap. 40 megapixels is comfortably above any real photo or map scan;
 * 16384 is the largest side most browsers' canvases and GPUs accept.
 */
export const MAX_IMAGE_PIXELS = 40_000_000;
export const MAX_IMAGE_SIDE = 16_384;

/**
 * Rejects an image whose declared dimensions would be dangerous to decode.
 * For a GIF these are the logical screen size from its header, which is the
 * canvas every frame is drawn onto.
 */
export function assertImageDimensionsWithinLimits(
  width: number,
  height: number,
): void {
  if (
    width > MAX_IMAGE_SIDE ||
    height > MAX_IMAGE_SIDE ||
    width * height > MAX_IMAGE_PIXELS
  ) {
    throw new ValidationError(
      `Image is too large: at most ${MAX_IMAGE_SIDE} pixels per side and ${MAX_IMAGE_PIXELS / 1_000_000} megapixels in total.`,
    );
  }
}

export interface UploadableFile {
  name: string;
  type: string;
  /**
   * Byte length, checked before the contents are read. Present on the
   * File that graphql-yoga hands resolvers, and supplied explicitly by the
   * one caller that pre-reads an upload (see readUploadedImage in the map
   * module's Mutation resolvers).
   */
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/**
 * Rejects content whose real format isn't the one its Content-Type claimed.
 *
 * image-size throws on anything it can't identify, so this doubles as a
 * "these bytes are an image at all" check — an HTML or SVG payload uploaded
 * as image/png never reaches disk.
 */
function assertContentMatchesType(buffer: Buffer, ext: string): void {
  const mismatch = new ValidationError(
    "File contents do not match the declared image type.",
  );

  let sniffed: ReturnType<typeof imageSize>;

  try {
    sniffed = imageSize(new Uint8Array(buffer));
  } catch {
    throw mismatch;
  }

  if (
    !sniffed.type ||
    !SNIFFED_TYPES_BY_EXTENSION[ext]?.includes(sniffed.type)
  ) {
    throw mismatch;
  }

  if (!sniffed.width || !sniffed.height) {
    throw mismatch;
  }

  assertImageDimensionsWithinLimits(sniffed.width, sniffed.height);
}

/** A saved file. `sizeBytes` is what is on disk, after metadata stripping. */
export interface StoredImage {
  url: string;
  sizeBytes: number;
}

export class LocalImageStore {
  async save(entityId: string, file: UploadableFile): Promise<StoredImage> {
    const ext = EXTENSION_BY_TYPE[file.type];

    if (!ext) {
      throw new ValidationError(
        "Invalid file type. Only JPEG, PNG, GIF, and WEBP are allowed.",
      );
    }

    if (file.name.length > 255) {
      throw new ValidationError(
        "File name is too long. Maximum length is 255 characters.",
      );
    }

    // Before arrayBuffer(), not after: reading first would materialize the
    // whole upload in the heap and only then decide it was too big, which
    // turns one request into an out-of-memory kill. The transport-level cap
    // in graphql/server.ts is what stops an oversize body reaching this far
    // at all; this is the check that still holds if it ever doesn't.
    if (file.size > MAX_BYTES) {
      throw new ValidationError("File size exceeds the maximum limit of 5MB.");
    }

    const original = Buffer.from(await file.arrayBuffer());

    // A declared Content-Type is just a claim by the uploader, and it is
    // what decides the extension the file is stored under — which in turn
    // decides the Content-Type it is later served with. Reconcile it
    // against what the bytes actually are so the two can't disagree.
    assertContentMatchesType(original, ext);

    // Camera metadata (EXIF GPS above all) is removed before the bytes reach
    // disk: every member who can load this file receives it unchanged. The
    // result is re-sniffed, so a stripped file is held to the same "these
    // bytes are the declared image" rule as the upload itself.
    const buffer = stripImageMetadata(original, ext);
    if (buffer !== original) {
      assertContentMatchesType(buffer, ext);
    }

    // Re-checked against the real length, since `size` is also only a claim
    // for any caller constructing an UploadableFile by hand.
    if (buffer.byteLength > MAX_BYTES) {
      throw new ValidationError("File size exceeds the maximum limit of 5MB.");
    }

    const filename = `${crypto.randomUUID()}.${ext}`;
    const diskPath = join(UPLOADS_DIR, entityId, filename);

    await mkdir(dirname(diskPath), { recursive: true });
    await writeFile(diskPath, buffer);

    return {
      url: `/uploads/${entityId}/${filename}`,
      sizeBytes: buffer.byteLength,
    };
  }

  /**
   * save(), then `commit` the url to whatever row will own it — deleting the
   * file again if that fails. The write has to come first (the row needs its
   * url), so without this every upload refused after it — a blank file name
   * the domain rejects, a note or map deleted mid-request — left a file on
   * disk that nothing references and no quota counts. Same shape as
   * AudioTrackService.uploadTrack.
   */
  async saveAndCommit<T>(
    ownerId: string,
    file: UploadableFile,
    commit: (url: string, sizeBytes: number) => Promise<T>,
  ): Promise<T> {
    const { url, sizeBytes } = await this.save(ownerId, file);
    try {
      return await commit(url, sizeBytes);
    } catch (error) {
      try {
        await this.delete(url);
      } catch {
        // The original failure is the one worth surfacing.
      }
      throw error;
    }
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
