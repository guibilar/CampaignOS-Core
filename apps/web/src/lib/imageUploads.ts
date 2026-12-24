// Single source of truth for the client half of every image upload. All of
// this used to be re-declared per call site — four copies of the 5MB constant,
// four copies of the accept string (in two different orders), four spellings
// of the same rejection message — and the account page had no size check at
// all. Mirrors the server's LocalImageStore
// (apps/api/src/modules/entities/infrastructure/LocalImageStore.ts): checking
// here first avoids uploading a large file in full only to have it rejected.

/** Mirrors LocalImageStore's MAX_BYTES. */
export const MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024;

/** Mirrors LocalImageStore's EXTENSION_BY_TYPE — the only types it accepts. */
export const ACCEPTED_IMAGE_TYPES = "image/jpeg,image/png,image/gif,image/webp";

/** Word-for-word what the server answers, so the two can't drift apart. */
export const OVERSIZE_IMAGE_MESSAGE =
  "File size exceeds the maximum limit of 5MB.";
