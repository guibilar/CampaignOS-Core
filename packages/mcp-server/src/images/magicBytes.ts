/**
 * The four formats CampaignOS accepts (LocalImageStore.EXTENSION_BY_TYPE).
 */
export type ImageMimeType =
  "image/jpeg" | "image/png" | "image/gif" | "image/webp";

/** LocalImageStore.MAX_BYTES. Mirrored so a doomed upload is refused here. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte);
}

/**
 * Identifies an image by its contents, never by its file extension.
 *
 * This is not belt-and-braces. LocalImageStore sniffs the bytes server-side
 * and rejects anything whose real format disagrees with the declared
 * Content-Type — so a `.png` that is actually a JPEG (which is common enough:
 * saved from a browser, renamed by hand) would be refused with a confusing
 * "file contents do not match" error if we trusted the name. Deriving the
 * type from the bytes makes the two sides agree by construction.
 *
 * It also does double duty as the "is this an image at all" check, which is
 * what stops upload-from-path being an arbitrary file-exfiltration tool: a
 * private key or a password database is not a PNG and never gets sent.
 *
 * Returns null for anything unrecognized.
 */
export function detectImageType(bytes: Uint8Array): ImageMimeType | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }

  // JPEG: SOI marker. The third byte is the start of the first segment
  // marker, always 0xFF, which distinguishes it from a bare 0xFFD8 pair
  // occurring in arbitrary binary.
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return "image/jpeg";
  }

  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) {
    return "image/gif";
  }

  // WEBP is a RIFF container: "RIFF" then a 4-byte length then "WEBP", so
  // the discriminating bytes sit at offset 8 and the length in between must
  // be skipped rather than matched.
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

export function extensionFor(mimeType: ImageMimeType): string {
  return {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/gif": "gif",
    "image/webp": "webp",
  }[mimeType];
}
