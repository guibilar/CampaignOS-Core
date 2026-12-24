import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";

import { JWT_SECRET } from "../../../config/env";

/**
 * How long a shared-image URL stays fetchable.
 *
 * Sized for a table, not for a page load: a Storyteller shows a portrait at
 * the start of a session and the window stays open on a player's desktop for
 * the rest of it. Shorter and an image would blank out mid-game; much longer
 * and a link pasted somewhere keeps working long after the reveal it belonged
 * to. Note what the expiry does NOT carry on its own — the route still
 * re-checks campaign membership on every request, so losing access revokes
 * the image immediately rather than at expiry.
 */
export const SHARED_IMAGE_TOKEN_TTL_SECONDS = 12 * 60 * 60;

/**
 * Marks a token as belonging to this feature, and binds the ciphertext to it
 * as associated data — a blob sealed for anything else under the same key
 * fails authentication here rather than being read as a grant.
 */
const TOKEN_TYPE = "shared-image";
const ASSOCIATED_DATA = Buffer.from(`campaignos:${TOKEN_TYPE}:v1`);

const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * Encrypted, not just signed — and that is the whole point of this file.
 *
 * The token used to be an HS256 JWT. A JWT's payload is base64url JSON that
 * anyone holding the URL can read, and this URL is handed to players in an
 * `<img src>`. Its `path` begins with the id of the very NPC, event or map
 * the Storyteller chose not to name, so a player could decode the middle
 * segment and learn exactly what the share was built to withhold.
 *
 * AES-256-GCM keeps the grant opaque and tamper-evident without a table: any
 * API instance holding JWT_SECRET can open it, so a share minted by one
 * instance is served by another. The key is derived with HKDF under its own
 * label rather than reusing JWT_SECRET's bytes directly, so the two uses of
 * one secret cannot be confused for each other.
 */
const KEY = Buffer.from(
  hkdfSync(
    "sha256",
    JWT_SECRET,
    Buffer.alloc(0),
    "campaignos shared-image token key v1",
    32,
  ),
);

/**
 * What a shared-image URL actually authorizes: one stored file, on behalf of
 * one campaign.
 *
 * `campaignId` is not a hint — it is the membership the route checks the
 * viewer against. It is written by the server (from the campaign the
 * Storyteller broadcasting is a member of, after the file has been confirmed
 * to belong to it), never taken from the client, which is what stops a token
 * for campaign A being minted over campaign B's file.
 */
export interface SharedImageGrant {
  path: string;
  campaignId: string;
}

interface SealedClaims {
  typ: string;
  path: string;
  campaignId: string;
  /** Expiry, epoch milliseconds. */
  exp: number;
}

export function signSharedImageToken(
  grant: SharedImageGrant,
  now: number = Date.now(),
): string {
  const claims: SealedClaims = {
    typ: TOKEN_TYPE,
    path: grant.path,
    campaignId: grant.campaignId,
    exp: now + SHARED_IMAGE_TOKEN_TTL_SECONDS * 1000,
  };
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", KEY, iv);
  cipher.setAAD(ASSOCIATED_DATA);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(claims), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString(
    "base64url",
  );
}

/**
 * The grant a token carries, or null for anything that is not one of ours —
 * a forged or altered token, an expired one, a session JWT, or a payload
 * missing the claims this feature writes.
 */
export function verifySharedImageToken(
  token: string,
  now: number = Date.now(),
): SharedImageGrant | null {
  try {
    const raw = Buffer.from(token, "base64url");
    if (raw.length <= IV_BYTES + TAG_BYTES) return null;

    const iv = raw.subarray(0, IV_BYTES);
    const tag = raw.subarray(raw.length - TAG_BYTES);
    const ciphertext = raw.subarray(IV_BYTES, raw.length - TAG_BYTES);
    const decipher = createDecipheriv("aes-256-gcm", KEY, iv);
    decipher.setAAD(ASSOCIATED_DATA);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");

    const claims = JSON.parse(plaintext) as Partial<SealedClaims>;
    if (
      claims.typ !== TOKEN_TYPE ||
      typeof claims.path !== "string" ||
      typeof claims.campaignId !== "string" ||
      typeof claims.exp !== "number" ||
      claims.exp <= now
    ) {
      return null;
    }

    return { path: claims.path, campaignId: claims.campaignId };
  } catch {
    return null;
  }
}
