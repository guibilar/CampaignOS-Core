import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";

import { JWT_SECRET } from "../config/env";

/**
 * A paging cursor whose position the caller cannot read.
 *
 * The filtered feeds (the dice-roll log, party chat) read past rows the viewer
 * may not see, and a plain `<iso>|<id>` cursor naming the last row *examined*
 * handed a Player that hidden row's exact timestamp and id — proof a hidden
 * roll or whisper existed, and when. So those feeds page from the last row they
 * actually *returned* whenever they can, and only when a scan runs out of
 * budget inside a hidden run — the one case where resuming from a visible row
 * would re-read that run forever — do they hand back the hidden position, and
 * then sealed.
 *
 * Same construction as `sharedImageToken.ts`: AES-256-GCM under a key
 * HKDF-derived from JWT_SECRET with its own label, so any instance can open a
 * cursor another minted, and nobody can read or forge one. The associated data
 * binds the cursor to its feed, campaign and viewer: replaying it anywhere else
 * fails authentication rather than paging from an arbitrary position.
 *
 * A sealed cursor is told apart from a plain one by its prefix, which a plain
 * cursor (it starts with an ISO year) can never carry.
 */
const SEALED_PREFIX = "s.";
const IV_BYTES = 12;
const TAG_BYTES = 16;
// A plain cursor is ~61 characters; sealed it is ~120. The bound keeps a
// client from making the server base64-decode and decrypt megabytes.
const MAX_SEALED_LENGTH = 256;

const KEY = Buffer.from(
  hkdfSync(
    "sha256",
    JWT_SECRET,
    Buffer.alloc(0),
    "campaignos sealed feed cursor key v1",
    32,
  ),
);

export type SealedCursorFeed = "diceRolls" | "chat";

/** Who and what a sealed cursor is valid for. */
export interface SealedCursorScope {
  feed: SealedCursorFeed;
  campaignId: string;
  viewerId: string;
}

function associatedData(scope: SealedCursorScope): Buffer {
  return Buffer.from(
    `campaignos:feed-cursor:v1:${scope.feed}:${scope.campaignId}:${scope.viewerId}`,
  );
}

export function isSealedCursor(value: string): boolean {
  return value.startsWith(SEALED_PREFIX);
}

/** Seals a plain encoded cursor so its position cannot be read. */
export function sealCursor(plain: string, scope: SealedCursorScope): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", KEY, iv);
  cipher.setAAD(associatedData(scope));
  const ciphertext = Buffer.concat([
    cipher.update(plain, "utf8"),
    cipher.final(),
  ]);
  return (
    SEALED_PREFIX +
    Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString("base64url")
  );
}

/**
 * The plain cursor a client-supplied `before` stands for: a plain cursor is
 * returned unchanged (the feed's own decoder validates it), a sealed one is
 * opened. Null for a sealed cursor that does not open under this scope —
 * forged, altered, or minted for another feed, campaign or viewer — which the
 * caller must reject rather than read as "start from the top".
 */
export function unsealCursor(
  value: string,
  scope: SealedCursorScope,
): string | null {
  if (!isSealedCursor(value)) {
    return value;
  }
  if (value.length > MAX_SEALED_LENGTH) {
    return null;
  }

  try {
    const raw = Buffer.from(value.slice(SEALED_PREFIX.length), "base64url");
    if (raw.length <= IV_BYTES + TAG_BYTES) return null;

    const iv = raw.subarray(0, IV_BYTES);
    const tag = raw.subarray(raw.length - TAG_BYTES);
    const ciphertext = raw.subarray(IV_BYTES, raw.length - TAG_BYTES);
    const decipher = createDecipheriv("aes-256-gcm", KEY, iv);
    decipher.setAAD(associatedData(scope));
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}
