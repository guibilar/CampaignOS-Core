import crypto from "node:crypto";

/**
 * Issuing and hashing the bearer credentials this app hands out: admin
 * invites, campaign invites, password resets, email-change confirmations, API
 * tokens and OAuth authorization codes.
 *
 * One implementation rather than the seven private copies this replaces. Those
 * were byte-identical in what they computed but had already drifted into four
 * shapes — a `generateToken()` returning both halves, a hash-only method with
 * the random draw inlined at the call site, a prefix-parameterised variant,
 * and a module-level `hash` function that no grep for "hashToken" would find.
 *
 * The consolidation is the point. Every credential in the system depends on
 * these two operations being right, and the changes a reviewer would ask for
 * — more entropy, a peppered HMAC so a leaked database is not directly
 * replayable, a constant-time lookup — were each a seven-file edit with no
 * compiler help and one easy-to-miss copy.
 */

/** 256 bits, base64url-encoded to 43 characters. */
const TOKEN_BYTES = 32;

/**
 * Longer than any credential this module issues (43 characters plus a short
 * kind prefix), with headroom. A presented value past it cannot match any
 * stored hash, so resolvers reject it before it reaches a rate-limit key or a
 * hash — both of which would otherwise be sized by the caller.
 */
export const MAX_CREDENTIAL_TOKEN_LENGTH = 128;

/** What issueCredentialToken's random half always looks like. */
const ISSUED_SECRET = /^[A-Za-z0-9_-]{43}$/;

/**
 * Whether `value` is `prefix` followed by exactly what this module issues.
 *
 * A shape check only — it proves nothing about the value being live — for a
 * door that wants to turn away obvious garbage before paying a hash and a
 * database lookup for it.
 */
export function hasIssuedTokenShape(value: string, prefix: string): boolean {
  return (
    value.startsWith(prefix) && ISSUED_SECRET.test(value.slice(prefix.length))
  );
}

/**
 * A fresh credential and the hash to persist for it.
 *
 * The plaintext is returned to the caller once and never stored; only
 * `tokenHash` reaches the database, so a database leak yields nothing directly
 * replayable against this endpoint.
 *
 * `prefix` is for credentials whose *kind* must be recognisable before they
 * are looked up — `sfp_` personal tokens, `sfo_` OAuth-minted tokens, `sfc_`
 * authorization codes. It is part of the plaintext and therefore part of what
 * gets hashed, so a token can never be validated against the wrong table.
 */
export function issueCredentialToken(prefix = ""): {
  token: string;
  tokenHash: string;
} {
  const token = `${prefix}${crypto.randomBytes(TOKEN_BYTES).toString("base64url")}`;

  return { token, tokenHash: hashCredentialToken(token) };
}

/**
 * The hash to look a presented credential up by.
 *
 * SHA-256 with no salt, deliberately: the lookup is `findByTokenHash`, so the
 * hash has to be derivable from the presented value alone. That is safe here
 * in a way it would not be for passwords, because these are 256-bit random
 * strings — there is no dictionary to run against them.
 */
export function hashCredentialToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}
