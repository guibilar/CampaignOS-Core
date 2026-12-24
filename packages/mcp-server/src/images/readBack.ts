import {
  UploadTooLargeError,
  type CampaignOSClient,
} from "../client/CampaignOSClient";
import { detectImageType } from "./magicBytes";

/**
 * The ceiling on an image handed back to the model inline.
 *
 * Base64 inflates by about a third, so 1MB of image is ~1.4MB of text
 * dropped straight into the context window — already a lot, and the 5MB an
 * upload permits would be ~6.8MB, which is simply not usable. Above the cap
 * the URL is returned instead, with a note saying why, rather than silently
 * omitting the image or blowing the context.
 *
 * Resizing would remove the ceiling, but it means a native image library
 * (sharp) for what is currently a dependency-free package. Deliberately not
 * done here.
 */
export const MAX_INLINE_IMAGE_BYTES = 1024 * 1024;

export interface InlineImage {
  type: "image";
  data: string;
  mimeType: string;
}

export type ImageReadBack =
  | { kind: "inline"; content: InlineImage }
  | { kind: "too-large"; note: string }
  | { kind: "unavailable"; note: string };

/**
 * Fetches an uploaded image and prepares it as MCP image content, so the
 * model can actually look at a portrait rather than be handed a URL it
 * cannot open.
 *
 * Never throws: an image that cannot be fetched is a degraded result, not a
 * failed tool call. The surrounding entity or note is still worth returning.
 */
export async function readImageBack(
  client: CampaignOSClient,
  path: string,
  /** The most this one image may take; MAX_INLINE_IMAGE_BYTES at most. */
  maxBytes: number = MAX_INLINE_IMAGE_BYTES,
): Promise<ImageReadBack> {
  const limit = Math.min(maxBytes, MAX_INLINE_IMAGE_BYTES);

  try {
    // Capped at the read, not after it: anything over the limit is going to
    // be refused anyway, so there is no reason to download it first.
    const { bytes } = await client.fetchUpload(path, { maxBytes: limit });

    // The bytes decide, not the served Content-Type. An image path is a
    // field any writer sets, so it can name any upload the reader may fetch
    // — an audio track included — and handing that back as image content
    // can make the host reject the whole tool result.
    const mimeType = detectImageType(bytes);

    if (!mimeType) {
      return {
        kind: "unavailable",
        note: `The file at ${path} is not a PNG, JPEG, GIF or WebP image.`,
      };
    }

    if (bytes.byteLength > limit) {
      return {
        kind: "too-large",
        note: `Image at ${path} is ${(bytes.byteLength / 1024 / 1024).toFixed(1)}MB, too large to include inline.`,
      };
    }

    return {
      kind: "inline",
      content: {
        type: "image",
        data: Buffer.from(bytes).toString("base64"),
        mimeType,
      },
    };
  } catch (error) {
    if (error instanceof UploadTooLargeError) {
      return {
        kind: "too-large",
        note: `Image at ${path} is over ${(limit / 1024 / 1024).toFixed(1)}MB, too large to include inline.`,
      };
    }

    return {
      kind: "unavailable",
      note: `Could not load the image at ${path}: ${error instanceof Error ? error.message : "unknown error"}`,
    };
  }
}
