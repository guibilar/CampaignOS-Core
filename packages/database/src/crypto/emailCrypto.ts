import crypto from "node:crypto";

/**
 * Reversible encryption for email addresses at rest, plus a separate
 * deterministic lookup hash — the same split the codebase already uses for
 * tokens (a raw value nobody stores, a hash that stands in for it), applied
 * here in the other direction: the raw value *is* what has to be stored
 * (email needs to be recoverable to send mail to), so it's AES-256-GCM
 * rather than one-way SHA-256.
 *
 * GCM's random-per-call IV makes two encryptions of the same email produce
 * different ciphertext, which is what makes it safe to keep — but it also
 * means the ciphertext can never back a `WHERE email = ?` lookup or a
 * `UNIQUE` constraint. hashEmailForLookup exists for exactly that: a
 * deterministic HMAC-SHA256 of the normalized address, stored alongside the
 * ciphertext in an `emailHash` column. HMAC rather than plain SHA-256
 * because email addresses are low-entropy — a plain hash would be reversible
 * by a dictionary/rainbow-table run the moment a DB leaked, defeating the
 * point. The two keys are deliberately separate secrets: whoever can compute
 * the lookup hash cannot decrypt, and vice versa.
 *
 * Deliberately no KMS, no per-row data keys, no rotation tooling — a static
 * secret pair in the process environment, at the same trust tier JWT_SECRET
 * already lives at. Worth revisiting if this app's data ever needs to meet a
 * compliance bar that specifically requires it; not a default worth building
 * ahead of that need.
 */

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const ENCRYPTION_KEY_BYTES = 32;
const MIN_HASH_KEY_LENGTH = 32;

function loadEncryptionKey(): Buffer {
  const raw = process.env.EMAIL_ENCRYPTION_KEY;

  if (!raw) {
    throw new Error(
      "Missing required environment variable: EMAIL_ENCRYPTION_KEY",
    );
  }

  const key = Buffer.from(raw, "base64");

  if (key.length !== ENCRYPTION_KEY_BYTES) {
    throw new Error(
      `EMAIL_ENCRYPTION_KEY must be a base64-encoded ${ENCRYPTION_KEY_BYTES}-byte ` +
        `AES-256 key (e.g. openssl rand -base64 32).`,
    );
  }

  return key;
}

function loadHashKey(): Buffer {
  const raw = process.env.EMAIL_HASH_KEY;

  if (!raw) {
    throw new Error("Missing required environment variable: EMAIL_HASH_KEY");
  }

  if (raw.length < MIN_HASH_KEY_LENGTH) {
    throw new Error(
      `EMAIL_HASH_KEY must be at least ${MIN_HASH_KEY_LENGTH} characters ` +
        `(e.g. openssl rand -base64 32).`,
    );
  }

  return Buffer.from(raw, "utf8");
}

/**
 * Encrypts a plaintext email for storage. Callers pass whatever they have —
 * normalization is the domain layer's job (User.normalizeEmail), not this
 * module's — this only has to round-trip whatever string it's given.
 *
 * Output layout is `iv || authTag || ciphertext`, base64-encoded as one
 * value so the column stays a single string rather than three.
 */
export function encryptEmail(plaintext: string): string {
  const key = loadEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return Buffer.concat([iv, authTag, ciphertext]).toString("base64");
}

/**
 * Reverses encryptEmail. Throws if `stored` was tampered with or encrypted
 * under a different key — GCM's auth tag makes that a hard failure rather
 * than silently returning garbage.
 */
export function decryptEmail(stored: string): string {
  const key = loadEncryptionKey();
  const buffer = Buffer.from(stored, "base64");

  const iv = buffer.subarray(0, IV_LENGTH);
  const authTag = buffer.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
  const ciphertext = buffer.subarray(IV_LENGTH + AUTH_TAG_LENGTH);

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
}

/**
 * Deterministic lookup value for a normalized email. The caller is
 * responsible for normalizing first (User.normalizeEmail) — this module has
 * no domain dependency and just hashes whatever string it's given, so two
 * different casings of the same address would otherwise hash differently
 * and defeat the point of a case-insensitive lookup column.
 */
export function hashEmailForLookup(normalizedEmail: string): string {
  const key = loadHashKey();

  return crypto
    .createHmac("sha256", key)
    .update(normalizedEmail, "utf8")
    .digest("hex");
}
